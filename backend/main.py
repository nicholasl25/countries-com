"""Game API. Implements the contract in `src/api/types.ts`:

    GET  /api/territory[?id=|?category=|?metric=]  -> Territory
    POST /api/guess             -> GuessResult   body: { territoryId, guess, year?, metric? }
    GET  /api/catalog[?year=]   -> Catalog
    GET  /api/catalog/{id}[?year=&metric=] -> CatalogDetail (+ coms overlay in the present)
    GET  /api/catalog/{id}/density?metric= -> density grids for one present-day metric
    GET  /api/metrics           -> present-day CoM targets that have data built
    GET  /api/world[?year=]     -> low-detail world map
    GET  /api/years             -> past years the catalog can time travel to
    GET  /api/reel              -> territories with enough history for a CoM reel (local)
    GET  /api/reel/recordings   -> files in recordings/raw + drafted captions (local)
    POST /api/reel/save         -> stash a recorded Short in recordings/raw (local)
    POST /api/reel/post         -> upload a raw Short to YouTube (local)
    GET  /api/reel/{id}         -> multi-year CoM + heatmap timeline (local)
    GET  /api/daily?date=YYYY-MM-DD -> DailyGame
    POST /api/daily/score           -> { percentile, plays, betterThan }
    GET  /api/daily/stats?date=     -> { plays, buckets }
    GET  /api/me/scores             -> { personalBest, scores }  (Bearer JWT)

`year` is population-only time travel (see `history.py`). `metric` picks a
present-day weight (people / forest / lights / cows); ignored when `year` is set.

`/api/reel*` is for the local-only Shorts page. Disabled when STATIC_DIR is
`/app/dist` (Docker/Fly) unless REEL_ENABLED=1.

    uvicorn main:app --reload --port 8787
"""

import datetime as dt
import json
import math
import os
import random
import re
import subprocess
import sys
from functools import cache
from pathlib import Path

# Local `.env` (repo root) for Supabase secrets; Fly injects env directly.
try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:
    pass

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

import history
import metrics as metric_data
import scores
from daily_schedule import ANSWERS, DAILY, DAILY_START, DAILY_TYPE_LABELS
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
REPO_DIR = Path(__file__).resolve().parent.parent
PIPELINE_DIR = REPO_DIR / "pipeline"
REEL_RAW_DIR = REPO_DIR / "recordings" / "raw"
REEL_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")
REEL_MAX_BYTES = 200 * 1024 * 1024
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


app = FastAPI(title="Countries-CoM API")
app.add_middleware(GZipMiddleware)
app.include_router(scores.router)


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


def reel_enabled() -> bool:
    """Reel tooling stays local by default; Fly sets STATIC_DIR=/app/dist."""
    flag = os.environ.get("REEL_ENABLED")
    if flag is not None:
        return flag.strip().lower() in ("1", "true", "yes", "on")
    return os.environ.get("STATIC_DIR") != "/app/dist"


def require_reel() -> None:
    if not reel_enabled():
        raise HTTPException(404, "Reel API is disabled on this server.")


@app.get("/api/reel")
def list_reels(min_years: int = 5) -> dict:
    """Territories with enough historical frames for a migration reel."""
    require_reel()
    years = max(2, min(min_years, 20))
    return {"territories": history.reel_catalog(years), "snapshotYears": history.reel_snapshot_years()}


def _load_pipeline_helpers():
    scripts = str(PIPELINE_DIR / "scripts")
    if scripts not in sys.path:
        sys.path.insert(0, scripts)
    import _yt_paths  # type: ignore[import-not-found]
    import post_reel  # type: ignore[import-not-found]
    import validate_short  # type: ignore[import-not-found]

    return _yt_paths, post_reel, validate_short


def _yt_cred_status() -> dict:
    try:
        yt_paths, _, _ = _load_pipeline_helpers()
        cred_dir = yt_paths.skill_dir()
    except Exception:
        return {"source": "missing", "hasToken": False, "hasEnv": False}
    has_token = (cred_dir / "token.json").is_file()
    has_env = (cred_dir / ".env").is_file()
    if cred_dir.resolve() == PIPELINE_DIR.resolve():
        source = "local" if (has_token or has_env) else "missing"
    elif "arena" in str(cred_dir).lower():
        source = "arena"
    else:
        source = "custom"
    return {"source": source, "hasToken": has_token, "hasEnv": has_env}


def _draft_for_file(path: Path) -> dict:
    try:
        _, post_reel, validate_short = _load_pipeline_helpers()
        meta = validate_short.parse_reel_meta(path)
        titles, desc_tmpl, settings = post_reel.load_templates()
        return {
            "territoryId": meta.get("territoryId"),
            "displayName": meta.get("displayName"),
            "fromYear": meta.get("fromYear"),
            "toYear": meta.get("toYear"),
            "title": post_reel.fill(titles[0], meta),
            "description": post_reel.fill(desc_tmpl, meta),
            "privacy": settings.get("default_privacy", "public"),
        }
    except Exception:
        return {"title": path.stem, "description": "#Shorts", "privacy": "public"}


@app.get("/api/reel/recordings")
def list_reel_recordings() -> dict:
    """Raw Shorts stashed for the local posting pipeline, with default captions."""
    require_reel()
    REEL_RAW_DIR.mkdir(parents=True, exist_ok=True)
    files = [
        p
        for p in REEL_RAW_DIR.iterdir()
        if p.is_file() and p.suffix.lower() in {".webm", ".mp4"}
    ]
    files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return {
        "auth": _yt_cred_status(),
        "recordings": [
            {
                "filename": p.name,
                "bytes": p.stat().st_size,
                "mtime": p.stat().st_mtime,
                "draft": _draft_for_file(p),
            }
            for p in files
        ],
    }


class ReelPostBody(BaseModel):
    filename: str
    title: str = Field(..., min_length=1, max_length=100)
    description: str = ""
    privacy: str = Field("public", pattern="^(public|unlisted|private)$")


@app.post("/api/reel/post")
def post_reel_endpoint(body: ReelPostBody) -> dict:
    """Validate, convert, and upload a raw Short via pipeline/scripts/post_reel.py."""
    require_reel()
    name = Path(body.filename).name
    if not REEL_NAME_RE.match(name) or Path(name).suffix.lower() not in {".webm", ".mp4"}:
        raise HTTPException(400, "Invalid recording filename.")
    src = REEL_RAW_DIR / name
    if not src.is_file():
        raise HTTPException(404, f'Recording "{name}" not found in recordings/raw/.')
    py = PIPELINE_DIR / ".venv" / "bin" / "python"
    if not py.is_file():
        raise HTTPException(500, "Pipeline venv missing. Run: npm run setup:pipeline")
    cmd = [
        str(py),
        str(PIPELINE_DIR / "scripts" / "post_reel.py"),
        "--file",
        str(src),
        "--title",
        body.title.strip()[:100],
        "--description",
        body.description,
        "--privacy",
        body.privacy,
        "--yes",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False, timeout=600)
    if proc.returncode != 0:
        msg = (proc.stderr or proc.stdout or "Upload failed.").strip()
        raise HTTPException(500, msg)
    # upload_short.py prints a JSON object near the end of stdout.
    out = proc.stdout
    match = re.search(r"\{\s*\"videoId\"[\s\S]*?\}", out)
    if match:
        try:
            return json.loads(match.group(0))
        except json.JSONDecodeError:
            pass
    return {"ok": True, "output": out.strip()}


@app.post("/api/reel/save")
async def save_reel(file: UploadFile = File(...)) -> dict:
    """Write a recorded 9:16 reel into recordings/raw/ (local pipeline)."""
    require_reel()
    name = Path(file.filename or "reel.webm").name
    if not REEL_NAME_RE.match(name) or Path(name).suffix.lower() not in {".webm", ".mp4"}:
        raise HTTPException(400, "Filename must be alphanumeric (plus . _ -) and .webm/.mp4.")
    data = await file.read()
    if not data:
        raise HTTPException(400, "Empty recording.")
    if len(data) > REEL_MAX_BYTES:
        raise HTTPException(413, "Recording is too large.")
    REEL_RAW_DIR.mkdir(parents=True, exist_ok=True)
    dest = REEL_RAW_DIR / name
    n = 2
    while dest.exists():
        dest = REEL_RAW_DIR / f"{dest.stem}-{n}{dest.suffix}"
        n += 1
    dest.write_bytes(data)
    return {"filename": dest.name, "path": str(dest), "bytes": len(data)}


@app.get("/api/reel/{territory_id}")
def get_reel(territory_id: str) -> dict:
    """HYDE before 1975, GHS after. Local reel studio."""
    require_reel()
    frames = history.blended_timeline(territory_id)
    if not frames:
        raise HTTPException(404, f'No historical frames for "{territory_id}".')

    return {
        "id": territory_id,
        "name": frames[-1]["name"],
        "fromYear": frames[0]["year"],
        "toYear": frames[-1]["year"],
        "frames": frames,
    }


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
