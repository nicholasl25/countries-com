"""Game API. Implements the contract in `src/api/types.ts`:

    GET  /api/territory[?id=|?category=|?metric=]  -> Territory
    POST /api/guess             -> GuessResult   body: { territoryId, guess, year?, metric? }
    GET  /api/catalog[?year=]   -> Catalog
    GET  /api/catalog/{id}[?year=&metric=] -> CatalogDetail (+ coms overlay in the present)
    GET  /api/catalog/{id}/density?metric= -> density grids for one present-day metric
    GET  /api/metrics           -> present-day CoM targets that have data built
    GET  /api/world[?year=]     -> low-detail world map
    GET  /api/years             -> past years the catalog can time travel to
    GET  /api/daily?date=YYYY-MM-DD -> DailyGame

`year` is population-only time travel (see `history.py`). `metric` picks a
present-day weight (people / forest / lights / cows); ignored when `year` is set.

    uvicorn main:app --reload --port 8787
"""

import csv
import datetime as dt
import json
import math
import os
import random
from functools import cache
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

import history
import metrics as metric_data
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
ANSWERS: dict[str, dict] = json.loads((DATA_DIR / "answers.json").read_text())["answers"]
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
    if metric == "population":
        return [t for t in PLAYABLE if in_category(t, category)]
    return [
        t
        for t in PLAYABLE
        if in_category(t, category) and metric_data.answer_for(metric, t.id, ANSWERS) is not None
    ]


# Fixed daily slots: Easy → State → Medium → Hard → Misc.
DAILY_TYPES = ("easy", "state", "medium", "hard", "misc")
DAILY_TYPE_LABELS = {
    "easy": "Easy",
    "state": "State",
    "medium": "Medium",
    "hard": "Hard",
    "misc": "Misc",
}


def load_daily() -> dict[dt.date, list[dict]]:
    """Hand-picked rounds: Easy, State, Medium, Hard, Misc.

    Easy/Medium/Hard also consider outline shape: compact/rounded/simple
    islands are easier; long asymmetric countries and archipelagos are harder
    (even when famous). See README and .cursor/rules/daily-difficulty.mdc.

    Misc can optionally time-travel (`misc_year`) OR use a present-day metric
    (`misc_metric`: forest / lights / cows) — not both.
    """
    schedule: dict[dt.date, list[dict]] = {}
    with open(DATA_DIR / "daily.csv", newline="") as f:
        for row in csv.DictReader(f):
            day = dt.date.fromisoformat(row["date"])
            if day in schedule:
                raise ValueError(f"daily.csv: {day} is listed twice")
            year_raw = (row.get("misc_year") or "").strip()
            misc_year = int(year_raw) if year_raw else None
            metric_raw = (row.get("misc_metric") or "").strip().lower()
            misc_metric = metric_data.normalize_metric(metric_raw) if metric_raw else "population"
            if misc_year is not None and misc_metric != "population":
                raise ValueError(f"daily.csv {day}: misc can't have both a year and a metric")
            if misc_year is not None and misc_year not in history.SNAPSHOTS:
                raise ValueError(f"daily.csv {day}: unknown misc year {misc_year}")
            if misc_metric != "population" and not metric_data.metric_available(misc_metric):
                raise ValueError(f"daily.csv {day}: metric {misc_metric} has no data built")
            rounds = []
            for kind in DAILY_TYPES:
                territory_id = (row.get(kind) or "").strip()
                if not territory_id:
                    raise ValueError(f"daily.csv {day}: missing {kind} round")
                year = misc_year if kind == "misc" else None
                metric = misc_metric if kind == "misc" else "population"
                if year is None:
                    t = TERRITORIES_BY_ID.get(territory_id)
                    if t is None:
                        raise ValueError(f"daily.csv {day}: unknown territory {territory_id}")
                    if metric_data.answer_for(metric, territory_id, ANSWERS) is None:
                        raise ValueError(f"daily.csv {day}: no {metric} data for {territory_id}")
                    if kind == "state" and "US States" not in t.categories:
                        raise ValueError(f"daily.csv {day}: {territory_id} is not a US state")
                    if kind in ("easy", "medium", "hard") and "Countries" not in t.categories:
                        raise ValueError(f"daily.csv {day}: {territory_id} is not a country")
                elif history.entry(year, territory_id) is None:
                    raise ValueError(f"daily.csv {day}: no {territory_id} in {year}")
                rounds.append({"type": kind, "id": territory_id, "year": year, "metric": metric})
            schedule[day] = rounds
    return schedule


DAILY = load_daily()
DAILY_START = min(DAILY, default=dt.date.today())

app = FastAPI(title="Countries.CoM API")
app.add_middleware(GZipMiddleware)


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

    Uses e^(−ln2 · (d/σ)²): 100 on the dot, still 50 at the 1σ ring, but flat
    near the CoM so close misses aren't punished as hard as a pure exponential.
    (~96 at 0.25σ, ~84 at 0.5σ, ~6 at 2σ.) Internally 0–1000, then /10 ceil."""
    x = distance / sigma_km
    points = max(0, round(1000 * math.exp(-SCORE_K * x * x)))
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
    """Present-day CoM targets that have answers built (population always)."""
    return {"metrics": metric_data.available_metrics()}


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
        if m != "population" and metric_data.answer_for(m, id, ANSWERS) is None:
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
    }


@app.get("/api/catalog/{territory_id}/density")
def get_catalog_density(territory_id: str, metric: str | None = None) -> dict:
    """Heat map for one present-day metric (catalog heatmap switcher)."""
    if territory_id not in ANSWERS:
        raise HTTPException(404, f'Unknown territory "{territory_id}".')
    m = parse_metric(metric)
    if m != "population" and metric_data.answer_for(m, territory_id, ANSWERS) is None:
        raise HTTPException(404, f'No {m} data for "{territory_id}".')
    return {"metric": m, "density": [g.model_dump() for g in density_for(territory_id, m)]}


@app.get("/api/daily")
def get_daily(date: str = "") -> dict:
    """`date` is the player's local date, so the game flips at their midnight."""
    try:
        day = dt.date.fromisoformat(date)
    except ValueError:
        raise HTTPException(400, "Expected ?date=YYYY-MM-DD.")
    # The furthest-ahead time zone (UTC+14) is at most a day past UTC.
    if day > dt.datetime.now(dt.timezone.utc).date() + dt.timedelta(days=1):
        raise HTTPException(403, "That daily game isn't out yet.")
    slots = DAILY.get(day)
    if not slots:
        raise HTTPException(404, f"No daily game for {day.isoformat()}.")
    rounds = []
    for slot in slots:
        label = DAILY_TYPE_LABELS[slot["type"]]
        metric = slot.get("metric") or "population"
        if slot["year"] is not None:
            label = f"{label} · {slot['year']}"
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
        # Day #1 is the first scheduled date (public launch).
        "number": (day - DAILY_START).days + 1,
        "rounds": rounds,
    }


@app.post("/api/guess")
def post_guess(body: GuessRequest) -> GuessResult:
    m = parse_metric(body.metric, body.year)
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
