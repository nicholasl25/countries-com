"""Mainland-only clipping for the local reel studio.

The game keeps full country outlines. Reels can drop far overseas clusters
and recompute CoM / density against that clipped shape. Raster caches use a
`__mainland` stem so they never reuse the full-country files.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

_BACKEND = Path(__file__).resolve().parents[2] / "backend"
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

import history
import mainland as mainland_data
import metrics as metric_data
from daily_schedule import ANSWERS


def wants_mainland(territory_id: str, requested: bool) -> bool:
    return bool(requested) and mainland_data.has_overseas(territory_id)


def cache_stem(territory_id: str, mainland: bool) -> str | None:
    return f"{territory_id}__mainland" if mainland else None


def clip_shape(shape: dict) -> dict:
    clipped = mainland_data.mainland_geometry(shape["geometry"])
    if clipped is None:
        return shape
    return {
        "type": "Feature",
        "properties": shape.get("properties") or {},
        "geometry": clipped,
    }


def reel_timeline(territory_id: str, mainland: bool = False) -> list[dict]:
    frames = history.blended_timeline(territory_id)
    if not mainland:
        return frames
    out: list[dict] = []
    stem = cache_stem(territory_id, True)
    for frame in frames:
        clipped = clip_shape(frame["shape"])
        if clipped["geometry"] == frame["shape"]["geometry"]:
            out.append(frame)
            continue
        payload = _mass_on_shape(territory_id, frame, clipped, stem)
        if payload is None:
            continue
        out.append({**frame, **payload, "shape": clipped})
    return out


def _mass_on_shape(territory_id: str, frame: dict, shape: dict, stem: str | None) -> dict | None:
    year = int(frame["year"])
    if frame.get("present") and territory_id in mainland_data.mainland_answers():
        answer = mainland_data.mainland_answers()[territory_id]
        density = mainland_data.mainland_density(territory_id)
        if density:
            return {
                "trueCom": {"lat": answer["lat"], "lon": answer["lon"]},
                "sigmaKm": answer["sigma_km"],
                "population": answer["population"],
                "areaKm2": answer["area_km2"],
                "density": density,
            }
        return history.ghs_on_shape(territory_id, year, shape, cache_stem=stem)
    source = frame.get("source")
    if source == "hyde" or (source is None and year < history.GHS_FROM):
        return history.hyde_on_shape(territory_id, year, shape, cache_stem=stem)
    ghs = history.ghs_on_shape(territory_id, year, shape, cache_stem=stem)
    if ghs is not None:
        return ghs
    return history.hyde_on_shape(territory_id, year, shape, cache_stem=stem)


def present_payload(territory_id: str, metric: str, mainland: bool) -> dict | None:
    """Present-day CoMs + one heat map, clipped when `mainland` is on."""
    if territory_id not in ANSWERS:
        return None
    metric = metric_data.normalize_metric(metric)
    use = wants_mainland(territory_id, mainland)
    pop_answers = mainland_data.mainland_answers() if use else ANSWERS
    if use and territory_id not in pop_answers:
        return None
    extra = (lambda m: mainland_data.mainland_metric_answers(m)) if use else None
    answer = metric_data.answer_for(metric, territory_id, pop_answers, extra(metric) if extra and metric != "population" else None)
    if answer is None:
        return None
    if metric == "population":
        density = mainland_data.mainland_density(territory_id) if use else _present_density(territory_id)
    else:
        density = (
            mainland_data.mainland_metric_density(metric, territory_id)
            if use
            else metric_data.load_metric_density(metric, territory_id)
        )
    return {
        "hasOverseas": mainland_data.has_overseas(territory_id),
        "mainland": use,
        "metric": metric,
        "coms": metric_data.coms_for(territory_id, pop_answers, extra),
        "density": density,
    }


def _present_density(territory_id: str) -> list[dict]:
    path = Path(__file__).resolve().parents[2] / "backend" / "data" / "density" / f"{territory_id}.json"
    if not path.exists():
        return []
    return json.loads(path.read_text())


def catalog_with_overseas(entries: list[dict]) -> list[dict]:
    return [{**entry, "hasOverseas": mainland_data.has_overseas(entry["id"])} for entry in entries]
