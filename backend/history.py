"""Time travel: the catalog on 1 January of a past year (see `build_history.py`).

Each year lists the countries and colonies that existed that day, under the
name they had then, plus the six continents with that year's population.
"""

import json
from functools import cache
from pathlib import Path

from territories import CONTINENT_NAMES, get_shape

HISTORY_DIR = Path(__file__).parent / "data" / "history"
_DATA = json.loads((HISTORY_DIR / "answers.json").read_text()) if (HISTORY_DIR / "answers.json").exists() else {"years": {}}
SNAPSHOTS: dict[int, dict[str, dict]] = {int(year): entries for year, entries in _DATA["years"].items()}
YEARS = sorted(SNAPSHOTS)
CATEGORIES = ["Countries", "Continents", *CONTINENT_NAMES]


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
