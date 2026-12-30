"""Country and subdivision choropleth timelines for the local reel studio."""

from __future__ import annotations

import json
from functools import cache
from pathlib import Path

from shapely.geometry import MultiPolygon, mapping, shape
from shapely.geometry.polygon import orient

from territories import TERRITORIES, get_shape

DATA = Path(__file__).resolve().parents[2] / "backend" / "data"
REGIONS = DATA / "regions"

SCOPES = {
    "world": {"name": "World", "source": "countries"},
    "us": {"name": "United States", "source": "states"},
    "canada": {"name": "Canada", "source": "canada"},
    "uk": {"name": "United Kingdom", "source": "uk"},
}

METRICS = {
    "income": {
        "label": "Income",
        "unit": "per person",
        "scopes": ("world", "us"),
    },
    "population": {
        "label": "Population",
        "unit": "people",
        "scopes": ("world", "us"),
    },
}

NOTES = {
    ("world", "income"): "GDP per person, PPP, in constant international dollars. World Bank. Gray means no figure that year.",
    ("world", "population"): "Population from the World Bank. Gray means no figure that year.",
    ("us", "income"): "Per capita personal income, in dollars. U.S. Bureau of Economic Analysis.",
    ("us", "population"): "Resident population. U.S. Bureau of Economic Analysis.",
}


def _round_coords(coords, digits: int):
    if isinstance(coords[0], (int, float)):
        return [round(c, digits) for c in coords]
    return [_round_coords(c, digits) for c in coords]


def _simplify(feature: dict, tol: float) -> dict | None:
    geom = shape(feature["geometry"]).simplify(tol, preserve_topology=True)
    parts = sorted(getattr(geom, "geoms", [geom]), key=lambda p: p.area, reverse=True)
    parts = [orient(p, sign=-1.0) for i, p in enumerate(parts) if p.area > 0 and (i == 0 or p.area >= 0.01)]
    if not parts:
        return None
    simple = mapping(parts[0] if len(parts) == 1 else MultiPolygon(parts))
    return {"type": simple["type"], "coordinates": _round_coords(simple["coordinates"], 2)}


@cache
def _series_file(name: str) -> dict:
    path = REGIONS / f"{name}.json"
    if not path.is_file():
        raise FileNotFoundError(
            f"Missing {path.name}. Run backend/.venv/bin/python backend/build_region_metrics.py"
        )
    return json.loads(path.read_text())


@cache
def region_timeline(scope: str, metric: str) -> dict:
    if scope not in SCOPES:
        raise KeyError(scope)
    spec = METRICS.get(metric)
    if spec is None or scope not in spec["scopes"]:
        raise KeyError(metric)

    source = SCOPES[scope]["source"]
    places = [t for t in TERRITORIES if t.source == source]
    tol = 0.18 if scope == "world" else 0.04
    features = []
    for place in places:
        geom = _simplify(get_shape(place.id), tol)
        if not geom:
            continue
        features.append(
            {
                "type": "Feature",
                "id": place.id,
                "properties": {"id": place.id, "name": place.name},
                "geometry": geom,
            }
        )

    packed = _series_file(metric if scope == "world" else f"us-{metric}")
    years = [int(y) for y in packed["years"]]
    series = packed["series"]
    note = NOTES[(scope, metric)]

    frames = []
    values_all: list[float] = []
    known = {f["id"] for f in features}
    for year in years:
        values = {}
        for tid, by_year in series.items():
            if tid not in known:
                continue
            value = by_year.get(str(year))
            if value is None:
                continue
            values[tid] = value
            values_all.append(value)
        if values:
            frames.append({"year": year, "values": values})

    if len(frames) < 2 or not values_all:
        raise ValueError("Not enough region frames")

    positive = [v for v in values_all if v > 0]
    return {
        "id": scope,
        "name": SCOPES[scope]["name"],
        "scope": scope,
        "metric": metric,
        "label": spec["label"],
        "unit": spec["unit"],
        "note": note,
        "fromYear": frames[0]["year"],
        "toYear": frames[-1]["year"],
        "min": min(positive),
        "max": max(positive),
        "shapes": {"type": "FeatureCollection", "features": features},
        "frames": frames,
    }
