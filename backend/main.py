"""Game API. Implements the contract in `src/api/types.ts`:

    GET  /api/territory[?id=|?category=|?metric=]  -> Territory
    POST /api/guess             -> GuessResult   body: { territoryId, guess, year?, metric? }
    GET  /api/catalog[?year=]   -> Catalog
    GET  /api/catalog/{id}[?year=&metric=] -> CatalogDetail (+ coms overlay in the present)
    GET  /api/catalog/{id}/density?metric= -> density grids for one present-day metric
    GET  /api/metrics           -> present-day CoM targets that have data built (+ capital)
    GET  /api/world[?year=]     -> low-detail world map
    GET  /api/years             -> past years the catalog can time travel to
    GET  /api/reel              -> territories with enough history for a CoM reel (local)
    GET  /api/reel/recordings   -> files in reel/recordings/raw + drafted captions (local)
    GET  /api/reel/recordings/{folder}/{name} -> stream a raw/composed/posted clip (local)
    DELETE /api/reel/recordings/{folder}/{name} -> delete a local recording (local)
    POST /api/reel/recordings/{name}/validate -> run validate_short.py (local)
    POST /api/reel/recordings/{name}/convert  -> webm→mp4 into reel/recordings/composed (local)
    POST /api/reel/save         -> stash a recorded Short in reel/recordings/raw (local)
    POST /api/reel/post         -> upload a raw Short to YouTube (local)
    GET  /api/reel/{id}         -> multi-year CoM + heatmap timeline (local)
    GET  /api/reel/{id}/landuse -> HYDE land-use timeline (local)
    GET  /api/reel/{id}/urban   -> HYDE urban/rural timeline (local)
    GET  /api/reel/{id}/overlay -> elevation or climate overlay grids (local)
    GET  /api/reel/{id}/climate -> temperature or precipitation change timeline (local)
    GET  /api/reel/{id}/carbon  -> fossil CO2 change timeline (local)
    GET  /api/daily?date=YYYY-MM-DD[&game=capitals] -> DailyGame
    POST /api/daily/score           -> { percentile, plays, betterThan }
    GET  /api/daily/stats?date=     -> { plays, buckets }
    GET  /api/me/scores             -> { personalBest, scores }  (Bearer JWT)

`year` is population-only time travel (see `history.py`). `metric` picks a
present-day target (people / forest / lights / cows / capital); ignored when
`year` is set. Capitals Daily is a separate schedule (`game=capitals`).

`/api/reel*` is for the local-only Shorts page. Disabled when STATIC_DIR is
`/app/dist` (Docker/Fly) unless REEL_ENABLED=1.

    uvicorn main:app --reload --port 8787
"""

import datetime as dt
import json
import math
import os
import random
import sys
from functools import cache
from pathlib import Path

# Local `.env` (repo root) for Supabase secrets; Fly injects env directly.
try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:
    pass

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

import capitals as capital_data
import history
import metrics as metric_data
import scores
from daily_schedule import (
    ANSWERS,
    CAPITAL_DAILY,
    CAPITAL_DAILY_START,
    DAILY,
    DAILY_START,
    DAILY_TYPE_LABELS,
)
from territories import (
    CATEGORIES,
    TERRITORIES,
    TERRITORIES_BY_ID,
    get_continents_preview,
    get_shape,
    get_world_preview,
)

EARTH_RADIUS_KM = 6371.0
SCORE_K = math.log(2)
DATA_DIR = Path(__file__).parent / "data"
# Built frontend. Locally this is the repo's dist/; the image sets STATIC_DIR.
DIST_DIR = Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parent.parent / "dist"))
PLAYABLE = [t for t in TERRITORIES if t.id in ANSWERS]

# A random-play pool that isn't a catalog group: the largest countries by area.
LARGEST_CATEGORY = "100 Largest Countries"
LARGEST = {
    t.id
    for t in sorted(
        (t for t in PLAYABLE if "Countries" in t.categories),
        key=lambda t: ANSWERS[t.id]["area_km2"],
        reverse=True,
    )[:100]
}


def in_category(t, category: str | None) -> bool:
    # "all" is the Random UI's every-territory pool, not a catalog group.
    if not category or category == "all":
        return True
    if category == LARGEST_CATEGORY:
        return t.id in LARGEST
    return category in t.categories


def playable_pool(metric: str, category: str | None):
    """Present-day random pool: category ∩ territories that have data for `metric`."""
    if metric == "capital":
        return [
            t
            for t in PLAYABLE
            if t.source != "continent"
            and in_category(t, category)
            and capital_data.capital_for(t.id) is not None
        ]
    if metric == "population":
        return [t for t in PLAYABLE if in_category(t, category)]
    return [
        t
        for t in PLAYABLE
        if in_category(t, category) and metric_data.answer_for(metric, t.id, ANSWERS) is not None
    ]


app = FastAPI(title="Countries-CoM API")
app.add_middleware(GZipMiddleware)
app.include_router(scores.router)

# Local Shorts studio (see reel/). Not copied into the Fly image.
_REEL_API = Path(__file__).resolve().parent.parent / "reel" / "api"
if _REEL_API.is_dir():
    if str(_REEL_API) not in sys.path:
        sys.path.insert(0, str(_REEL_API))
    from routes import router as reel_router  # noqa: E402

    app.include_router(reel_router)


class LatLon(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class GuessRequest(BaseModel):
    territoryId: str
    guess: LatLon
    # Present-day when omitted; a time-travel year for historical daily rounds.
    year: int | None = None
    # Present-day CoM weight; ignored (and forced to population) when year is set.
    metric: str | None = None


class DensityGrid(BaseModel):
    """Mass density on a lat/lon grid (row 0 = north), for the heat map."""

    west: float
    south: float
    east: float
    north: float
    width: int
    height: int
    values: str  # base64, one byte per cell: 0 = empty, 1–255 = low to high


class GuessResult(BaseModel):
    trueCom: LatLon
    sigmaKm: float  # spread, treating mass as a 2D normal around the CoM
    distanceKm: float
    score: int
    density: list[DensityGrid]  # one per group of nearby parts of the territory
    metric: str = "population"
    capitalName: str | None = None
    capitals: list[dict] | None = None


@cache
def load_density(territory_id: str) -> list[DensityGrid]:
    path = DATA_DIR / "density" / f"{territory_id}.json"
    if not path.exists():
        return []
    return [DensityGrid.model_validate(g) for g in json.loads(path.read_text())]


def parse_metric(metric: str | None, year: int | None = None) -> str:
    """Time travel is population-only; unknown metrics 400."""
    if year is not None:
        return "population"
    if metric == "capital":
        if not capital_data.available():
            raise HTTPException(404, 'Metric "capital" is not available yet.')
        return "capital"
    try:
        m = metric_data.normalize_metric(metric)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err
    if m != "population" and not metric_data.metric_available(m):
        raise HTTPException(404, f'Metric "{m}" is not available yet.')
    return m


def density_for(territory_id: str, metric: str) -> list[DensityGrid]:
    if metric == "population":
        return load_density(territory_id)
    return [DensityGrid.model_validate(g) for g in metric_data.load_metric_density(metric, territory_id)]


def distance_km(a: LatLon, b: LatLon) -> float:
    """Great-circle (haversine) distance."""
    lat1, lon1, lat2, lon2 = map(math.radians, (a.lat, a.lon, b.lat, b.lon))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def score(distance: float, sigma_km: float) -> int:
    """0–100, judged relative to how spread out the territory's people are (σ).

    Uses e^(−ln2 · r) where r = (d/σ)² inside 1σ and d/σ outside. Still 100 on
    the dot and 50 at the 1σ ring; the square keeps a flat top near the CoM, then
    past 1σ the drop is the plain exponential (~96 at 0.25σ, ~84 at 0.5σ, ~25 at
    2σ). Continuous and monotonic in d. Internally 0–1000, then /10 ceil."""
    x = distance / sigma_km
    # Square only inside the 1σ ring; beyond that leave (d/σ) unsquared.
    r = x * x if x < 1 else x
    points = max(0, round(1000 * math.exp(-SCORE_K * r)))
    return math.ceil(points / 10)


def territory_json(territory_id: str, year: int | None = None) -> dict:
    if year is not None:
        check_year(year)
        e = history.entry(year, territory_id)
        if e is None:
            raise HTTPException(404, f'No territory "{territory_id}" in {year}.')
        return {
            "id": territory_id,
            "name": e["name"],
            "region": history.region(e),
            "shape": history.get_shape_on(year, territory_id),
        }
    t = TERRITORIES_BY_ID.get(territory_id)
    if t is None or territory_id not in ANSWERS:
        raise HTTPException(404, f'Unknown territory "{territory_id}".')
    return {"id": t.id, "name": t.name, "region": t.region, "shape": get_shape(t.id)}


@app.get("/api/metrics")
def get_metrics() -> dict:
    """Present-day play targets that have answers built (population always)."""
    metrics = metric_data.available_metrics()
    if capital_data.available():
        metrics = [
            *metrics,
            {
                "id": "capital",
                "label": "Capital",
                "shortLabel": "Capital",
                "noun": "capital",
                "massLabel": "Capital",
                "heatLow": "Fewer people",
                "heatHigh": "More",
                "unit": "people",
            },
        ]
    return {"metrics": metrics}


@app.get("/api/territory")
def get_territory(
    id: str | None = None,
    category: str | None = None,
    year: int | None = None,
    metric: str | None = None,
) -> dict:
    """A specific territory, or a random one. With `year`, from that year's catalog."""
    m = parse_metric(metric, year)
    if year is not None:
        check_year(year)
        if id:
            return {**territory_json(id, year), "metric": m}
        pool = history.playable_ids(year, category)
        if not pool:
            raise HTTPException(404, f'No territories in "{category}" for {year}.')
        return {**territory_json(random.choice(pool), year), "metric": m}
    if id:
        body = territory_json(id)
        if m == "capital":
            t = TERRITORIES_BY_ID.get(id)
            if t is None or t.source == "continent" or capital_data.capital_for(id) is None:
                raise HTTPException(404, f'No capital for "{id}".')
        elif m != "population" and metric_data.answer_for(m, id, ANSWERS) is None:
            raise HTTPException(404, f'No {m} data for "{id}".')
        return {**body, "metric": m}
    pool = playable_pool(m, category)
    if not pool:
        raise HTTPException(404, f'No territories in "{category}" for {m}.')
    return {**territory_json(random.choice(pool).id), "metric": m}


def check_year(year: int) -> None:
    if year not in history.SNAPSHOTS:
        raise HTTPException(404, f"Time travel to {year} isn't available.")


@app.get("/api/years")
def get_years() -> dict:
    return {"years": history.YEARS}


@app.get("/api/catalog")
def get_catalog(year: int | None = None) -> dict:
    if year is not None:
        check_year(year)
        entries = history.SNAPSHOTS[year]
        used = {c for e in entries.values() for c in history.categories(e)}
        return {
            "year": year,
            "categories": [c for c in history.CATEGORIES if c in used],
            "territories": [
                {
                    "id": territory_id,
                    "name": e["name"],
                    "region": history.region(e),
                    "categories": history.categories(e),
                    "mapName": e["name"] if e["border"] else None,
                    "modernName": e["today"],
                }
                for territory_id, e in sorted(entries.items(), key=lambda item: item[1]["name"])
            ],
        }
    used = {c for t in PLAYABLE for c in t.categories}
    return {
        "year": None,
        "categories": [c for c in CATEGORIES if c in used],
        "territories": [
            {
                "id": t.id,
                "name": t.name,
                "region": t.region,
                "categories": t.categories,
                "mapName": t.preview_name,
                "modernName": None,
            }
            for t in sorted(PLAYABLE, key=lambda t: t.name)
        ],
    }


@app.get("/api/world")
def get_world(year: int | None = None) -> dict:
    if year is not None:
        check_year(year)
        return history.get_world_preview(year)
    return get_world_preview()


@app.get("/api/continents")
def get_continents() -> dict:
    return get_continents_preview()


@app.get("/api/catalog/{territory_id}")
def get_catalog_entry(territory_id: str, year: int | None = None, metric: str | None = None) -> dict:
    # Catalog heat maps stay on CoM metrics; capital is a separate overlay.
    if metric == "capital":
        metric = "population"
    m = parse_metric(metric, year)
    if year is not None:
        check_year(year)
        e = history.entry(year, territory_id)
        if e is None:
            raise HTTPException(404, f'No territory "{territory_id}" in {year}.')
        return {
            "territory": {
                "id": territory_id,
                "name": e["name"],
                "region": history.region(e),
                "shape": history.get_shape_on(year, territory_id),
            },
            "year": year,
            "modernName": e["today"],
            "metric": "population",
            "trueCom": {"lat": e["lat"], "lon": e["lon"]},
            "sigmaKm": e["sigma_km"],
            "population": e["population"],
            "mass": e["population"],
            "areaKm2": e["area_km2"],
            "density": history.load_density(year, territory_id),
            "coms": None,
            "capital": None,
        }
    territory = territory_json(territory_id)
    answer = metric_data.answer_for(m, territory_id, ANSWERS)
    if answer is None:
        raise HTTPException(404, f'No {m} data for "{territory_id}".')
    pop = ANSWERS[territory_id]
    return {
        "territory": territory,
        "year": None,
        "modernName": None,
        "metric": m,
        "trueCom": {"lat": answer["lat"], "lon": answer["lon"]},
        "sigmaKm": answer["sigma_km"],
        "population": pop["population"],
        "mass": answer["mass"],
        "areaKm2": pop["area_km2"],
        "density": [g.model_dump() for g in density_for(territory_id, m)],
        "coms": metric_data.coms_for(territory_id, ANSWERS),
        "capital": capital_data.catalog_payload(territory_id),
    }


@app.get("/api/catalog/{territory_id}/density")
def get_catalog_density(territory_id: str, metric: str | None = None) -> dict:
    """Heat map for one present-day metric (catalog heatmap switcher)."""
    if territory_id not in ANSWERS:
        raise HTTPException(404, f'Unknown territory "{territory_id}".')
    if metric == "capital":
        raise HTTPException(400, "Capital is not a heat-map metric.")
    m = parse_metric(metric)
    if m != "population" and metric_data.answer_for(m, territory_id, ANSWERS) is None:
        raise HTTPException(404, f'No {m} data for "{territory_id}".')
    return {"metric": m, "density": [g.model_dump() for g in density_for(territory_id, m)]}


@app.get("/api/daily")
def get_daily(date: str = "", game: str = "com") -> dict:
    """`date` is the player's local date, so the game flips at their midnight."""
    try:
        day = dt.date.fromisoformat(date)
    except ValueError:
        raise HTTPException(400, "Expected ?date=YYYY-MM-DD.")
    # The furthest-ahead time zone (UTC+14) is at most a day past UTC.
    if day > dt.datetime.now(dt.timezone.utc).date() + dt.timedelta(days=1):
        raise HTTPException(403, "That daily game isn't out yet.")
    capitals_game = (game or "com").strip().lower() == "capitals"
    if game and game.strip().lower() not in ("", "com", "capitals"):
        raise HTTPException(400, 'game must be "com" or "capitals".')
    schedule = CAPITAL_DAILY if capitals_game else DAILY
    start = CAPITAL_DAILY_START if capitals_game else DAILY_START
    slots = schedule.get(day)
    if not slots:
        raise HTTPException(404, f"No daily game for {day.isoformat()}.")
    rounds = []
    for slot in slots:
        label = DAILY_TYPE_LABELS[slot["type"]]
        metric = slot.get("metric") or "population"
        if slot["year"] is not None:
            label = f"{label} · {slot['year']}"
        elif metric == "capital":
            pass
        elif metric != "population":
            label = f"{label} · {metric_data.METRIC_META[metric]['shortLabel']}"
        rounds.append(
            {
                "type": slot["type"],
                "label": label,
                "year": slot["year"],
                "metric": metric,
                "territory": territory_json(slot["id"], slot["year"]),
            }
        )
    return {
        "date": day.isoformat(),
        # CoM Day #1 is the first scheduled date. Capitals starts at Day #0.
        "number": (day - start).days + (0 if capitals_game else 1),
        "rounds": rounds,
    }


@app.post("/api/guess")
def post_guess(body: GuessRequest) -> GuessResult:
    m = parse_metric(body.metric, body.year)
    if m == "capital":
        t = TERRITORIES_BY_ID.get(body.territoryId)
        cap = capital_data.capital_for(body.territoryId)
        pop = ANSWERS.get(body.territoryId)
        if t is None or t.source == "continent" or cap is None or pop is None:
            raise HTTPException(404, f'No capital for "{body.territoryId}".')
        points = cap["points"]

        def dist(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
            return distance_km(LatLon(lat=lat1, lon=lon1), LatLon(lat=lat2, lon=lon2))

        nearest, d = capital_data.nearest(body.guess.lat, body.guess.lon, points, dist)
        scale = capital_data.scale_km(pop["area_km2"])
        return GuessResult(
            trueCom=LatLon(lat=nearest["lat"], lon=nearest["lon"]),
            sigmaKm=scale,
            distanceKm=d,
            score=score(d, scale),
            density=density_for(body.territoryId, "population"),
            metric="capital",
            capitalName=nearest["name"],
            capitals=points,
        )
    if body.year is not None:
        check_year(body.year)
        answer = history.entry(body.year, body.territoryId)
        if answer is None:
            raise HTTPException(404, f'No territory "{body.territoryId}" in {body.year}.')
        density = [DensityGrid.model_validate(g) for g in history.load_density(body.year, body.territoryId)]
        true_com = LatLon(lat=answer["lat"], lon=answer["lon"])
        sigma = answer["sigma_km"]
    else:
        raw = metric_data.answer_for(m, body.territoryId, ANSWERS)
        if raw is None:
            raise HTTPException(404, f'Unknown territory "{body.territoryId}" for {m}.')
        density = density_for(body.territoryId, m)
        true_com = LatLon(lat=raw["lat"], lon=raw["lon"])
        sigma = raw["sigma_km"]
    d = distance_km(body.guess, true_com)
    return GuessResult(
        trueCom=true_com,
        sigmaKm=sigma,
        distanceKm=d,
        score=score(d, sigma),
        density=density,
        metric=m,
    )


# The frontend expects errors as { "error": "message" }.
@app.exception_handler(HTTPException)
async def http_error(_: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse({"error": exc.detail}, status_code=exc.status_code)


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        {"error": "Expected { territoryId, guess: { lat, lon }, year?, metric? }."},
        status_code=400,
    )


# After the API routes, so /api is never served as a file. Unknown paths get
# index.html so path-based frontend routes (/daily, /catalog/germany, …) work.
if DIST_DIR.is_dir():
    DIST_ROOT = DIST_DIR.resolve()

    def spa_file(full_path: str = "") -> FileResponse:
        if full_path:
            candidate = (DIST_DIR / full_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(DIST_ROOT):
                return FileResponse(candidate)
        return FileResponse(DIST_DIR / "index.html")

    @app.get("/")
    def spa_root() -> FileResponse:
        return spa_file()

    @app.get("/{full_path:path}")
    def spa(full_path: str) -> FileResponse:
        return spa_file(full_path)
