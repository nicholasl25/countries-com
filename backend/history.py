"""Time travel: the catalog on 1 January of a past year (see `build_history.py`).

Each year lists the countries and colonies that existed that day, under the
name they had then, plus the six continents with that year's population.
"""

import json
import math
import threading
from functools import cache
from pathlib import Path

from territories import CONTINENT_NAMES, get_shape

HISTORY_DIR = Path(__file__).parent / "data" / "history"
DATA_DIR = Path(__file__).parent / "data"
GHS_DIR = DATA_DIR / "raw" / "ghs"
GHS_CACHE_DIR = DATA_DIR / "raw" / "reel_ghs"
_DATA = json.loads((HISTORY_DIR / "answers.json").read_text()) if (HISTORY_DIR / "answers.json").exists() else {"years": {}}
SNAPSHOTS: dict[int, dict[str, dict]] = {int(year): entries for year, entries in _DATA["years"].items()}
YEARS = sorted(SNAPSHOTS)
CATEGORIES = ["Countries", "Continents", *CONTINENT_NAMES]
# GHS-POP R2023A epochs start in 1975 (every 5 years through 2025).
# HYDE 3.2.1 covers decades before 1975; each post-1975 year uses its own
# true GHS-POP epoch raster (never the 2025 raster reused for earlier years).
GHS_FROM = 1975
GHS_PRESENT = 2025
GHS_EPOCHS = (1975, 1980, 1985, 1990, 1995, 2000, 2005, 2010, 2015, 2020)

_ghs_lock = threading.Lock()


def entry(year: int, territory_id: str) -> dict | None:
    return SNAPSHOTS.get(year, {}).get(territory_id)


def categories(e: dict) -> list[str]:
    return ["Countries", e["continent"]] if e["continent"] else ["Continents"]


def region(e: dict) -> str:
    return e["continent"] or "Continent"


def in_category(year: int, territory_id: str, category: str | None) -> bool:
    """Whether a historical territory belongs in a Random/catalog pool."""
    e = entry(year, territory_id)
    if e is None:
        return False
    if not category or category == "all":
        return True
    if category == "100 Largest Countries":
        # Same idea as the present game: the 100 biggest countries by area that year.
        countries = sorted(
            ((i, x) for i, x in SNAPSHOTS[year].items() if x["continent"]),
            key=lambda item: item[1]["area_km2"],
            reverse=True,
        )[:100]
        return territory_id in {i for i, _ in countries}
    return category in categories(e)


def playable_ids(year: int, category: str | None = None) -> list[str]:
    return [i for i in SNAPSHOTS[year] if in_category(year, i, category)]


@cache
def _borders() -> dict[str, dict]:
    data = json.loads((HISTORY_DIR / "borders.geojson").read_text())
    return {f["properties"]["key"]: f["geometry"] for f in data["features"]}


def get_shape_on(year: int, territory_id: str) -> dict:
    """GeoJSON Feature for a territory as it was in `year`."""
    e = SNAPSHOTS[year][territory_id]
    if e["border"] is None:
        return {**get_shape(territory_id), "properties": {"name": e["name"]}}
    return {"type": "Feature", "properties": {"name": e["name"]}, "geometry": _borders()[e["border"]]}


@cache
def load_density(year: int, territory_id: str) -> list[dict]:
    path = HISTORY_DIR / "density" / str(year) / f"{territory_id}.json"
    return json.loads(path.read_text()) if path.exists() else []


def _present_density(territory_id: str) -> list[dict]:
    path = DATA_DIR / "density" / f"{territory_id}.json"
    return json.loads(path.read_text()) if path.exists() else []


def ghs_raster_path(year: int) -> Path | None:
    """Path to the true GHS-POP R2023A 30ss GeoTIFF for `year`, if present."""
    name = f"GHS_POP_E{year}_GLOBE_R2023A_4326_30ss_V1_0.tif"
    for candidate in (GHS_DIR / name, DATA_DIR / "raw" / name):
        if candidate.exists():
            return candidate
    return None


def ghs_on_shape(territory_id: str, year: int, shape: dict) -> dict | None:
    """True GHS-POP `year` epoch mass clipped to `shape`. Cached under data/raw/reel_ghs/."""
    raster_path = ghs_raster_path(year)
    if raster_path is None:
        return None
    cache = GHS_CACHE_DIR / str(year) / f"{territory_id}.json"
    if cache.exists():
        return json.loads(cache.read_text())
    try:
        import rasterio
        from compute_com import center_of_mass
    except ImportError:
        return None
    try:
        # GDAL/rasterio is not safe to share across FastAPI worker threads.
        with _ghs_lock:
            with rasterio.open(raster_path) as src:
                computed = center_of_mass(src, shape)
    except Exception:
        return None
    if computed is None:
        return None
    answer, density = computed
    pop = answer["population"]
    # A bad GeoTIFF tile can decode as a huge finite number instead of raising.
    if not (0 < pop < 12_000_000_000) or not math.isfinite(answer["sigma_km"]) or answer["sigma_km"] <= 0:
        return None
    if not all(math.isfinite(v) for v in (answer["lat"], answer["lon"])):
        return None
    payload = {
        "trueCom": {"lat": answer["lat"], "lon": answer["lon"]},
        "sigmaKm": answer["sigma_km"],
        "population": answer["population"],
        "areaKm2": answer["area_km2"],
        "density": density,
    }
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(payload) + "\n")
    return payload


def blended_timeline(territory_id: str) -> list[dict]:
    """HYDE decades before 1975, true GHS-POP 5-year epochs from 1975 through 2025."""
    from daily_schedule import ANSWERS
    from territories import TERRITORIES_BY_ID

    present_ghs: dict | None = None
    present_name: str | None = None
    if territory_id in ANSWERS:
        answer = ANSWERS[territory_id]
        t = TERRITORIES_BY_ID.get(territory_id)
        present_name = t.name if t else territory_id
        present_ghs = {
            "trueCom": {"lat": answer["lat"], "lon": answer["lon"]},
            "sigmaKm": answer["sigma_km"],
            "population": answer["population"],
            "areaKm2": answer["area_km2"],
            "density": _present_density(territory_id),
        }

    all_hyde = timeline_frames(territory_id)
    frames: list[dict] = [{**f, "source": "hyde"} for f in all_hyde if f["year"] < GHS_FROM]
    hyde_post = {f["year"]: f for f in all_hyde if f["year"] >= GHS_FROM}

    for year in GHS_EPOCHS:
        if year in hyde_post:
            base = hyde_post[year]
            ghs = ghs_on_shape(territory_id, year, base["shape"])
            if ghs is not None:
                frames.append({**base, **ghs, "source": "ghs"})
            else:
                # Epoch raster not downloaded yet — keep the real HYDE decade,
                # never substitute another year's GHS raster.
                frames.append({**base, "source": "hyde"})
            continue

        # Off-decade GHS epochs (1975, 1985, 1995, 2005, 2015, 2020).
        if year in (2015, 2020):
            if present_ghs is None:
                continue
            shape = get_shape(territory_id)
            name = present_name or territory_id
            modern = None
        else:
            prev_e = entry(year - 5, territory_id)
            next_e = entry(year + 5, territory_id)
            if prev_e is None or next_e is None:
                continue
            # Use the following decade's border when it changed mid-decade
            # (e.g. reunified Germany for 1995), keeping exact CShapes outlines.
            shape = get_shape_on(year + 5, territory_id)
            name = next_e["name"]
            modern = next_e["today"]

        ghs = ghs_on_shape(territory_id, year, shape)
        if ghs is None:
            continue
        frames.append(
            {
                "year": year,
                "name": name,
                "modernName": modern,
                **ghs,
                "shape": shape,
                "source": "ghs",
            }
        )

    if present_ghs is not None:
        frames.append(
            {
                "year": GHS_PRESENT,
                "name": present_name or (frames[-1]["name"] if frames else territory_id),
                "modernName": None,
                **present_ghs,
                "shape": get_shape(territory_id),
                "present": True,
                "source": "ghs",
            }
        )
    return frames


def timeline_frames(territory_id: str) -> list[dict]:
    """One frame per historical year this territory exists (oldest first)."""
    frames: list[dict] = []
    for year in YEARS:
        e = entry(year, territory_id)
        if e is None:
            continue
        frames.append(
            {
                "year": year,
                "name": e["name"],
                "modernName": e["today"],
                "trueCom": {"lat": e["lat"], "lon": e["lon"]},
                "sigmaKm": e["sigma_km"],
                "population": e["population"],
                "areaKm2": e["area_km2"],
                "shape": get_shape_on(year, territory_id),
                "density": load_density(year, territory_id),
            }
        )
    return frames


def reel_catalog(min_years: int = 5) -> list[dict]:
    """Territories with enough historical frames for a CoM migration reel."""
    by_id: dict[str, list[int]] = {}
    names: dict[str, str] = {}
    modern: dict[str, str | None] = {}
    for year in YEARS:
        for tid, e in SNAPSHOTS[year].items():
            by_id.setdefault(tid, []).append(year)
            names[tid] = e["name"]
            modern[tid] = e["today"]
    from daily_schedule import ANSWERS

    out = []
    for tid, years in sorted(by_id.items(), key=lambda item: (-len(item[1]), names[item[0]])):
        hyde = [y for y in years if y < GHS_FROM]
        if len(hyde) < min_years and tid not in ANSWERS:
            continue
        if len(years) < min_years:
            continue
        out.append(
            {
                "id": tid,
                "name": names[tid],
                "modernName": modern[tid],
                "years": len(years) + (1 if tid in ANSWERS else 0),
                "fromYear": years[0],
                "toYear": GHS_PRESENT if tid in ANSWERS else years[-1],
            }
        )
    return out


def reel_snapshot_years() -> list[int]:
    return sorted({y for y in YEARS if y < GHS_FROM} | set(GHS_EPOCHS) | {GHS_PRESENT})


def _round_coords(coords, digits: int):
    if isinstance(coords[0], (int, float)):
        return [round(c, digits) for c in coords]
    return [_round_coords(c, digits) for c in coords]


@cache
def get_world_preview(year: int) -> dict:
    """That year's countries at low detail, named as in its catalog."""
    from shapely.geometry import MultiPolygon, mapping, shape
    from shapely.geometry.polygon import orient

    features = []
    for e in SNAPSHOTS[year].values():
        if e["border"] is None:
            continue
        geom = shape(_borders()[e["border"]]).simplify(0.2, preserve_topology=True)
        parts = sorted(getattr(geom, "geoms", [geom]), key=lambda p: p.area, reverse=True)
        # Simplifying can collapse or flip specks; d3 draws a flipped one as the
        # whole globe. Keep the main part even when the place is tiny.
        parts = [orient(p, sign=-1.0) for i, p in enumerate(parts) if p.area > 0 and (i == 0 or p.area >= 0.01)]
        if not parts:
            continue
        simple = mapping(parts[0] if len(parts) == 1 else MultiPolygon(parts))
        features.append(
            {
                "type": "Feature",
                "properties": {"name": e["name"]},
                "geometry": {"type": simple["type"], "coordinates": _round_coords(simple["coordinates"], 2)},
            }
        )
    return {"type": "FeatureCollection", "features": features}
