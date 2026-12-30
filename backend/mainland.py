"""Mainland-only outlines for countries with overseas or far-flung parts.

A country "has overseas" when some land sits far from the main cluster
(metropolitan France vs Réunion, contiguous US vs Alaska/Hawaii, Spain vs
the Canaries, …). Nearby islands stay. Two-part homelands and archipelagos
(Malaysia, French Polynesia, Kiribati) keep every part. Used by the local
reel studio; the game keeps full country outlines.
"""

from __future__ import annotations

import json
import math
from functools import cache
from pathlib import Path

from shapely.geometry import MultiPolygon, mapping, shape
from shapely.ops import nearest_points, unary_union
from shapely.validation import make_valid

from territories import TERRITORIES, TERRITORIES_BY_ID, get_shape

DATA_DIR = Path(__file__).parent / "data"
MAINLAND_DIR = DATA_DIR / "mainland"

# Degrees: parts closer than this share a cluster (Corsica with France, etc.).
CLUSTER_GAP_DEG = 2.5
# Keep a cluster when its nearest shore is this close to the main cluster.
NEAR_KM = 700.0
# If another cluster is this large, the country is a multi-part homeland
# (Malaysia, Kiribati, …), not a mainland with overseas. Shares use km² so
# high-latitude degree-area does not treat Alaska as a second mainland.
COEQUAL_SHARE = 0.25

EARTH_RADIUS_KM = 6371.0


def _haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def _valid(geom):
    return geom if geom.is_valid else make_valid(geom)


def _polygons(geom) -> list:
    geom = _valid(geom)
    if geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom]
    if geom.geom_type == "MultiPolygon":
        return [p for p in geom.geoms if not p.is_empty]
    out = []
    for part in getattr(geom, "geoms", []):
        out.extend(_polygons(part))
    return out


def _near_boxes(a, b) -> bool:
    g = CLUSTER_GAP_DEG
    return a[0] - g <= b[2] and b[0] - g <= a[2] and a[1] - g <= b[3] and b[1] - g <= a[3]


def _clusters(polys: list) -> list[list]:
    items = [{"poly": p, "box": p.bounds, "area": p.area} for p in polys]
    clusters: list[list] = [[item] for item in items]
    changed = True
    while changed:
        changed = False
        for i in range(len(clusters)):
            for j in range(i + 1, len(clusters)):
                if any(_near_boxes(a["box"], b["box"]) for a in clusters[i] for b in clusters[j]):
                    clusters[i].extend(clusters[j])
                    del clusters[j]
                    changed = True
                    break
            if changed:
                break
    return clusters


def _poly_km2(poly) -> float:
    lat = poly.centroid.y
    return poly.area * (111.32**2) * max(0.2, math.cos(math.radians(lat)))


def _cluster_area(cluster: list) -> float:
    return sum(_poly_km2(item["poly"]) for item in cluster)


def _cluster_geom(cluster: list):
    return _valid(unary_union([item["poly"] for item in cluster]))


def _nearest_km(a, b) -> float:
    p1, p2 = nearest_points(a, b)
    return _haversine_km(p1.x, p1.y, p2.x, p2.y)


def _geojson_geometry(geom) -> dict:
    mapped = mapping(geom)
    return json.loads(json.dumps(mapped))


def _union_polygons(parts: list):
    merged = _valid(unary_union(parts))
    polys = _polygons(merged)
    if not polys:
        return None
    if len(polys) == 1:
        return polys[0]
    return MultiPolygon(polys)


def mainland_geometry(geometry: dict) -> dict | None:
    """Drop far overseas clusters. Returns None when nothing would change."""
    polys = _polygons(shape(geometry))
    if len(polys) < 2:
        return None
    clusters = _clusters(polys)
    if len(clusters) < 2:
        return None
    clusters.sort(key=_cluster_area, reverse=True)
    main = clusters[0]
    main_area = _cluster_area(main)
    # Two large landmasses (Malaysia, Kiribati, French Polynesia, …) are a
    # homeland / archipelago, not a mainland plus overseas.
    if any(_cluster_area(cluster) >= COEQUAL_SHARE * main_area for cluster in clusters[1:]):
        return None
    main_geom = _cluster_geom(main)
    kept = [main]
    dropped = False
    for cluster in clusters[1:]:
        dist = _nearest_km(main_geom, _cluster_geom(cluster))
        if dist <= NEAR_KM:
            kept.append(cluster)
        else:
            dropped = True
    if not dropped:
        return None
    parts = [item["poly"] for cluster in kept for item in cluster]
    merged = _union_polygons(parts)
    if merged is None:
        return None
    return _geojson_geometry(merged)


@cache
def has_overseas(territory_id: str) -> bool:
    t = TERRITORIES_BY_ID.get(territory_id)
    if t is None or t.source != "countries":
        return False
    return mainland_geometry(get_shape(territory_id)["geometry"]) is not None


def overseas_ids() -> list[str]:
    return [t.id for t in TERRITORIES if has_overseas(t.id)]


def mainland_shape(territory_id: str) -> dict:
    feature = get_shape(territory_id)
    clipped = mainland_geometry(feature["geometry"])
    if clipped is None:
        return feature
    return {"type": "Feature", "properties": feature["properties"], "geometry": clipped}


@cache
def mainland_answers() -> dict[str, dict]:
    path = MAINLAND_DIR / "answers.json"
    if not path.exists():
        return {}
    return json.loads(path.read_text()).get("answers", {})


def mainland_density(territory_id: str) -> list[dict]:
    path = MAINLAND_DIR / "density" / f"{territory_id}.json"
    if not path.exists():
        return []
    return json.loads(path.read_text())


@cache
def mainland_metric_answers(metric: str) -> dict[str, dict]:
    path = MAINLAND_DIR / "metrics" / metric / "answers.json"
    if not path.exists():
        return {}
    return json.loads(path.read_text()).get("answers", {})


def mainland_metric_density(metric: str, territory_id: str) -> list[dict]:
    path = MAINLAND_DIR / "metrics" / metric / "density" / f"{territory_id}.json"
    if not path.exists():
        return []
    return json.loads(path.read_text())


def mainland_ready(territory_id: str) -> bool:
    return territory_id in mainland_answers()


def use_mainland(territory_id: str, requested: bool) -> bool:
    return bool(requested) and has_overseas(territory_id) and mainland_ready(territory_id)
