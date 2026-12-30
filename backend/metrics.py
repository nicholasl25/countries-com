"""Present-day CoM metrics beyond population (forest, lights, cows).

Population stays in `data/answers.json` + `data/density/`. Extra metrics live
under `data/metrics/<id>/` with the same answers + density shape. Time travel
is population-only and never reads these files.
"""

from __future__ import annotations

import json
from functools import cache
from pathlib import Path

DATA_DIR = Path(__file__).parent / "data"
METRICS_DIR = DATA_DIR / "metrics"

# Present-day playable targets. `population` is the default (blue); the others
# are catalog/game modes with their own theme colors on the frontend.
METRIC_IDS = ("population", "forest", "lights", "cows")

METRIC_META = {
    "population": {
        "id": "population",
        "label": "People",
        "shortLabel": "People",
        "noun": "population",
        "massLabel": "Population",
        "heatLow": "Fewer people",
        "heatHigh": "More",
        "unit": "people",
    },
    "forest": {
        "id": "forest",
        "label": "Forest",
        "shortLabel": "Forest",
        "noun": "forest biomass",
        "massLabel": "Aboveground biomass",
        "heatLow": "Less biomass",
        "heatHigh": "More",
        "unit": "metric tons",
    },
    "lights": {
        "id": "lights",
        "label": "Lights",
        "shortLabel": "Lights",
        "noun": "night lights",
        "massLabel": "Night lights",
        "heatLow": "Darker",
        "heatHigh": "Brighter",
        "unit": "nanoWatts/cm²/sr",
    },
    "cows": {
        "id": "cows",
        "label": "Cows",
        "shortLabel": "Cows",
        "noun": "cows",
        "massLabel": "Enteric methane",
        "heatLow": "Fewer cows",
        "heatHigh": "More",
        "unit": "metric tons CH₄",
    },
}


def is_metric(metric: str | None) -> bool:
    return metric in METRIC_IDS


def normalize_metric(metric: str | None) -> str:
    if not metric or metric == "population":
        return "population"
    if metric not in METRIC_IDS:
        raise ValueError(f'Unknown metric "{metric}".')
    return metric


@cache
def load_metric_answers(metric: str) -> dict[str, dict]:
    """Answers for one non-population metric, or {} if not built yet."""
    metric = normalize_metric(metric)
    if metric == "population":
        return {}
    path = METRICS_DIR / metric / "answers.json"
    if not path.exists():
        return {}
    return json.loads(path.read_text())["answers"]


@cache
def load_metric_density(metric: str, territory_id: str) -> list[dict]:
    metric = normalize_metric(metric)
    if metric == "population":
        return []
    path = METRICS_DIR / metric / "density" / f"{territory_id}.json"
    if not path.exists():
        return []
    return json.loads(path.read_text())


def metric_available(metric: str) -> bool:
    metric = normalize_metric(metric)
    if metric == "population":
        return True
    return bool(load_metric_answers(metric))


def available_metrics() -> list[dict]:
    return [METRIC_META[m] for m in METRIC_IDS if metric_available(m)]


def answer_for(
    metric: str,
    territory_id: str,
    population_answers: dict[str, dict],
    metric_answers: dict[str, dict] | None = None,
) -> dict | None:
    """Raw answer dict with lat/lon/sigma_km/mass (and area for population)."""
    metric = normalize_metric(metric)
    if metric == "population":
        a = population_answers.get(territory_id)
        if a is None:
            return None
        return {
            "lat": a["lat"],
            "lon": a["lon"],
            "sigma_km": a["sigma_km"],
            "mass": a["population"],
            "area_km2": a["area_km2"],
        }
    answers = load_metric_answers(metric) if metric_answers is None else metric_answers
    a = answers.get(territory_id)
    if a is None:
        return None
    return {
        "lat": a["lat"],
        "lon": a["lon"],
        "sigma_km": a["sigma_km"],
        "mass": a.get("mass", a.get("population", 0)),
        "area_km2": a.get("area_km2"),
    }


def coms_for(
    territory_id: str,
    population_answers: dict[str, dict],
    metric_answers_for=None,
) -> dict[str, dict | None]:
    """Every metric's CoM for the catalog overlay (null when that place has no mass)."""
    out: dict[str, dict | None] = {}
    for metric in METRIC_IDS:
        if not metric_available(metric):
            continue
        extra = None if metric_answers_for is None or metric == "population" else metric_answers_for(metric)
        a = answer_for(metric, territory_id, population_answers, extra)
        if a is None:
            out[metric] = None
            continue
        out[metric] = {
            "trueCom": {"lat": a["lat"], "lon": a["lon"]},
            "sigmaKm": a["sigma_km"],
            "mass": a["mass"],
        }
    return out
