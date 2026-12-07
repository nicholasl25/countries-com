"""Game API. Implements the contract in `src/api/types.ts`:

    GET  /api/territory[?id=|?category=]  -> Territory (random, optionally within a category
                                             or "100 Largest Countries")
    POST /api/guess             -> GuessResult   body: { territoryId, guess: { lat, lon } }
    GET  /api/catalog[?year=]   -> Catalog       list of territories by category
    GET  /api/catalog/{id}[?year=] -> CatalogDetail territory + answer + heat map
    GET  /api/world[?year=]     -> low-detail world map (GeoJSON) for catalog previews
    GET  /api/years             -> past years the catalog can time travel to
    GET  /api/daily?date=YYYY-MM-DD -> DailyGame typed rounds (from data/daily.csv)

`year` picks a time-travel snapshot (see `history.py`); without it, the
catalog is the present.

Answers and density grids come from `data/` (see `compute_com.py`). In the game
they only leave the server as part of a guess result; the catalog shows them
on purpose.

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
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import history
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
    if not category:
        return True
    if category == LARGEST_CATEGORY:
        return t.id in LARGEST
    return category in t.categories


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
    """Hand-picked rounds: Easy, State, Medium, Hard, Misc (+ optional year)."""
    schedule: dict[dt.date, list[dict]] = {}
    with open(DATA_DIR / "daily.csv", newline="") as f:
        for row in csv.DictReader(f):
            day = dt.date.fromisoformat(row["date"])
            if day in schedule:
                raise ValueError(f"daily.csv: {day} is listed twice")
            year_raw = (row.get("misc_year") or "").strip()
            misc_year = int(year_raw) if year_raw else None
            if misc_year is not None and misc_year not in history.SNAPSHOTS:
                raise ValueError(f"daily.csv {day}: unknown misc year {misc_year}")
            rounds = []
            for kind in DAILY_TYPES:
                territory_id = (row.get(kind) or "").strip()
                if not territory_id:
                    raise ValueError(f"daily.csv {day}: missing {kind} round")
                year = misc_year if kind == "misc" else None
                if year is None:
                    t = TERRITORIES_BY_ID.get(territory_id)
                    if territory_id not in ANSWERS or t is None:
                        raise ValueError(f"daily.csv {day}: unknown territory {territory_id}")
                    if kind == "state" and "US States" not in t.categories:
                        raise ValueError(f"daily.csv {day}: {territory_id} is not a US state")
                    if kind in ("easy", "medium", "hard") and "Countries" not in t.categories:
                        raise ValueError(f"daily.csv {day}: {territory_id} is not a country")
                elif history.entry(year, territory_id) is None:
                    raise ValueError(f"daily.csv {day}: no {territory_id} in {year}")
                rounds.append({"type": kind, "id": territory_id, "year": year})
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


class DensityGrid(BaseModel):
    """Population density on a lat/lon grid (row 0 = north), for the heat map."""

    west: float
    south: float
    east: float
    north: float
    width: int
    height: int
    values: str  # base64, one byte per cell: 0 = no people, 1–255 = low to high


class GuessResult(BaseModel):
    trueCom: LatLon
    sigmaKm: float  # population spread, treating it as a 2D normal around the CoM
    distanceKm: float
    score: int
    density: list[DensityGrid]  # one per group of nearby parts of the territory


@cache
def load_density(territory_id: str) -> list[DensityGrid]:
    path = DATA_DIR / "density" / f"{territory_id}.json"
    if not path.exists():
        return []
    return [DensityGrid.model_validate(g) for g in json.loads(path.read_text())]


def distance_km(a: LatLon, b: LatLon) -> float:
    """Great-circle (haversine) distance."""
    lat1, lon1, lat2, lon2 = map(math.radians, (a.lat, a.lon, b.lat, b.lon))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def score(distance: float, sigma_km: float) -> int:
    """0–100, judged relative to how spread out the territory's people are
    (σ): 100 on the dot, and 2× fewer points per σ of distance — 50 at 1σ,
    25 at 2σ, 13 at 3σ. The 0–1000 score, divided by 10 and rounded up."""
    points = max(0, round(1000 * math.exp(-SCORE_K * distance / sigma_km)))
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


@app.get("/api/territory")
def get_territory(id: str | None = None, category: str | None = None, year: int | None = None) -> dict:
    """A specific territory, or a random one. With `year`, from that year's catalog."""
    if year is not None:
        check_year(year)
        if id:
            return territory_json(id, year)
        pool = history.playable_ids(year, category)
        if not pool:
            raise HTTPException(404, f'No territories in "{category}" for {year}.')
        return territory_json(random.choice(pool), year)
    if id:
        return territory_json(id)
    pool = [t for t in PLAYABLE if in_category(t, category)]
    if not pool:
        raise HTTPException(404, f'No territories in "{category}".')
    return territory_json(random.choice(pool).id)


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
def get_catalog_entry(territory_id: str, year: int | None = None) -> dict:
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
            "trueCom": {"lat": e["lat"], "lon": e["lon"]},
            "sigmaKm": e["sigma_km"],
            "population": e["population"],
            "areaKm2": e["area_km2"],
            "density": history.load_density(year, territory_id),
        }
    territory = territory_json(territory_id)
    answer = ANSWERS[territory_id]
    return {
        "territory": territory,
        "year": None,
        "modernName": None,
        "trueCom": {"lat": answer["lat"], "lon": answer["lon"]},
        "sigmaKm": answer["sigma_km"],
        "population": answer["population"],
        "areaKm2": answer["area_km2"],
        "density": [g.model_dump() for g in load_density(territory_id)],
    }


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
        if slot["year"] is not None:
            label = f"{label} · {slot['year']}"
        rounds.append(
            {
                "type": slot["type"],
                "label": label,
                "year": slot["year"],
                "territory": territory_json(slot["id"], slot["year"]),
            }
        )
    return {
        "date": day.isoformat(),
        # Day #0 is the first scheduled date (soft launch); Day #1 is the public start.
        "number": (day - DAILY_START).days,
        "rounds": rounds,
    }


@app.post("/api/guess")
def post_guess(body: GuessRequest) -> GuessResult:
    if body.year is not None:
        check_year(body.year)
        answer = history.entry(body.year, body.territoryId)
        if answer is None:
            raise HTTPException(404, f'No territory "{body.territoryId}" in {body.year}.')
        density = [DensityGrid.model_validate(g) for g in history.load_density(body.year, body.territoryId)]
    else:
        answer = ANSWERS.get(body.territoryId)
        if answer is None:
            raise HTTPException(404, f'Unknown territory "{body.territoryId}".')
        density = load_density(body.territoryId)
    true_com = LatLon(lat=answer["lat"], lon=answer["lon"])
    d = distance_km(body.guess, true_com)
    return GuessResult(
        trueCom=true_com,
        sigmaKm=answer["sigma_km"],
        distanceKm=d,
        score=score(d, answer["sigma_km"]),
        density=density,
    )


# The frontend expects errors as { "error": "message" }.
@app.exception_handler(HTTPException)
async def http_error(_: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse({"error": exc.detail}, status_code=exc.status_code)


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        {"error": "Expected { territoryId, guess: { lat, lon }, year? }."},
        status_code=400,
    )


# After the API routes, so /api is never served as a file. Hash routes need only index.html.
if DIST_DIR.is_dir():
    app.mount("/", StaticFiles(directory=DIST_DIR, html=True), name="site")
