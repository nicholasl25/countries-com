"""Present-day capital cities for the Countries-Cap game.

Coordinates live in `data/capitals.json` (built by `build_capitals.py`).
Continents have no capital. South Africa and Bolivia score against the
nearest official capital.
"""

from __future__ import annotations

import json
import math
from functools import cache
from pathlib import Path

DATA_DIR = Path(__file__).parent / "data"
CAPITALS_PATH = DATA_DIR / "capitals.json"

# 50 points at this many km, scaled by territory size. Floor keeps tiny places fair.
MIN_SCALE_KM = 15.0
SCALE_RADIUS = 0.35


@cache
def load_capitals() -> dict[str, dict]:
    if not CAPITALS_PATH.exists():
        return {}
    return json.loads(CAPITALS_PATH.read_text())["capitals"]


def available() -> bool:
    return bool(load_capitals())


def capital_for(territory_id: str) -> dict | None:
    return load_capitals().get(territory_id)


def scale_km(area_km2: float) -> float:
    """Distance that scores 50: a fraction of the equal-area radius."""
    radius = math.sqrt(max(float(area_km2), 1.0) / math.pi)
    return max(MIN_SCALE_KM, SCALE_RADIUS * radius)


def nearest(guess_lat: float, guess_lon: float, points: list[dict], distance_km) -> tuple[dict, float]:
    """Closest official capital and the great-circle distance to it."""
    best = points[0]
    best_d = distance_km(guess_lat, guess_lon, best["lat"], best["lon"])
    for point in points[1:]:
        d = distance_km(guess_lat, guess_lon, point["lat"], point["lon"])
        if d < best_d:
            best, best_d = point, d
    return best, best_d


def catalog_payload(territory_id: str) -> dict | None:
    cap = capital_for(territory_id)
    if cap is None:
        return None
    return {"name": cap["name"], "points": cap["points"]}
