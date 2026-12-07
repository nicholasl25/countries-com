"""Build `data/borders/subdivisions.geojson`: Canada's 13 provinces and
territories and the UK's 4 nations, from Natural Earth 1:50m (public domain),
the same scale as the world-atlas country borders.

    python build_subdivisions.py
"""

import json
import urllib.request
from pathlib import Path

OUT = Path(__file__).parent / "data" / "borders" / "subdivisions.geojson"
NATURAL_EARTH = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson"
ADMIN_1_URL = f"{NATURAL_EARTH}/ne_50m_admin_1_states_provinces.geojson"
MAP_UNITS_URL = f"{NATURAL_EARTH}/ne_50m_admin_0_map_units.geojson"
DIGITS = 4  # ~11 m, finer than the ~1 km population grid


def _fetch(url: str) -> dict:
    print(f"Downloading {url}")
    with urllib.request.urlopen(url) as response:
        return json.load(response)


def _round(coords):
    if isinstance(coords[0], (int, float)):
        return [round(c, DIGITS) for c in coords]
    return [_round(c) for c in coords]


def _feature(name: str, country: str, geometry: dict) -> dict:
    return {
        "type": "Feature",
        "properties": {"name": name, "country": country},
        "geometry": {"type": geometry["type"], "coordinates": _round(geometry["coordinates"])},
    }


def main() -> None:
    admin_1 = _fetch(ADMIN_1_URL)
    canada = [
        _feature(f["properties"]["name"], "Canada", f["geometry"])
        for f in admin_1["features"]
        if f["properties"]["adm0_a3"] == "CAN"
    ]
    map_units = _fetch(MAP_UNITS_URL)
    uk = [
        _feature(f["properties"]["GEOUNIT"], "United Kingdom", f["geometry"])
        for f in map_units["features"]
        if f["properties"]["ADM0_A3"] == "GBR"
    ]
    if len(canada) != 13 or len(uk) != 4:
        raise SystemExit(f"Expected 13 Canadian and 4 UK parts, got {len(canada)} and {len(uk)}.")

    features = sorted(canada + uk, key=lambda f: (f["properties"]["country"], f["properties"]["name"]))
    OUT.write_text(json.dumps({"type": "FeatureCollection", "features": features}) + "\n")
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
