"""Offline step for time travel: the catalog as it was on 1 January of every
decade from 1890 to 2010, with that day's borders and that year's population.

Borders are CShapes 2.0 (Schvitz et al. 2022, ETH Zürich): independent states
and dependent territories, 1886–2019. `data/history_names.csv` gives each
CShapes name the name it had on that date, plus today's name for plain renames
(Dahomey -> Benin), so search finds both.

Population is HYDE 3.2.1 (Klein Goldewijk et al. 2017, CC0): 5 arc-minute
(~9 km) population counts. Only the grids for these years (~10 MB each) are
read out of the 5.3 GB baseline zip, using HTTP range requests.

Continents keep today's outlines with that year's population. US states,
Canadian provinces and UK nations are present-day only.

    python build_history.py

Writes data/history/answers.json, data/history/borders.geojson (each border
used by any year, once) and data/history/density/<year>/<id>.json.
"""

import csv
import io
import json
import struct
import urllib.request
import zipfile
import zlib
from pathlib import Path

import inflate64
import rasterio
from shapely.geometry import MultiPolygon, Point, mapping, shape
from shapely.geometry.polygon import orient
from shapely.prepared import prep

from build_continents import polygonal
from compute_com import center_of_mass
from territories import CONTINENT_NAMES, _slug, get_shape

YEARS = list(range(1890, 2011, 10))
DATA_DIR = Path(__file__).parent / "data"
RAW_DIR = DATA_DIR / "raw" / "history"
OUT_DIR = DATA_DIR / "history"
CSHAPES_PATH = RAW_DIR / "CShapes-2.0.geojson"
CSHAPES_URL = "https://icr.ethz.ch/data/cshapes/CShapes-2.0.geojson"
HYDE_ZIP_URL = "https://archaeology.datastations.nl/api/access/datafile/5490328"  # HYDE3_2_1-baseline.zip
ZIP_DEFLATE64 = 9
HYDE_CELL_KM = 9.3  # 5 arc-minutes at the equator
SIMPLIFY_DEG = 0.01  # ~1 km, well under a HYDE cell
DIGITS = 4


class HttpRangeFile(io.RawIOBase):
    """A read-only, seekable view of a remote file, fetched with Range
    requests, so `zipfile` can pull single members out of a huge archive."""

    def __init__(self, url: str):
        # The API redirects to a signed object-store URL; resolve it once.
        with urllib.request.urlopen(urllib.request.Request(url, headers={"Range": "bytes=0-0"})) as r:
            self.url = r.geturl()
            self.size = int(r.headers["Content-Range"].split("/")[1])
        self.pos = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, offset: int, whence: int = 0) -> int:
        self.pos = {0: offset, 1: self.pos + offset, 2: self.size + offset}[whence]
        return self.pos

    def read(self, n: int = -1) -> bytes:
        end = self.size if n < 0 else min(self.pos + n, self.size)
        if end <= self.pos:
            return b""
        request = urllib.request.Request(self.url, headers={"Range": f"bytes={self.pos}-{end - 1}"})
        with urllib.request.urlopen(request) as r:
            data = r.read()
        self.pos += len(data)
        return data


def read_member(archive: zipfile.ZipFile, name: str) -> bytes:
    """The HYDE zip is Deflate64, which `zipfile` can list but not unpack."""
    info = archive.getinfo(name)
    f = archive.fp
    f.seek(info.header_offset)
    name_len, extra_len = struct.unpack("<HH", f.read(30)[26:30])
    f.seek(info.header_offset + 30 + name_len + extra_len)
    data = f.read(info.compress_size)
    if info.compress_type == ZIP_DEFLATE64:
        return inflate64.Inflater().inflate(data)
    return zlib.decompress(data, -15) if info.compress_type == zipfile.ZIP_DEFLATED else data


def hyde_path(year: int) -> Path:
    return RAW_DIR / f"hyde_popc_{year}.tif"


def ensure_inputs() -> None:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    if not CSHAPES_PATH.exists():
        print(f"Downloading {CSHAPES_URL} (~26 MB)...")
        urllib.request.urlretrieve(CSHAPES_URL, CSHAPES_PATH)
    missing = [y for y in YEARS if not hyde_path(y).exists()]
    if not missing:
        return
    with zipfile.ZipFile(HttpRangeFile(HYDE_ZIP_URL)) as archive:
        for year in missing:
            member = f"baseline/asc/{year}AD_pop/popc_{year}AD.asc"
            print(f"Reading {member} from the HYDE 3.2.1 zip...")
            asc = RAW_DIR / f"popc_{year}AD.asc"
            asc.write_bytes(read_member(archive, member))
            # A GeoTIFF reads windows quickly; the ASCII grid has to be scanned.
            with rasterio.open(asc) as src:
                profile = src.profile | {
                    "driver": "GTiff",
                    "crs": "EPSG:4326",
                    "compress": "deflate",
                    "tiled": True,
                    "blockxsize": 256,
                    "blockysize": 256,
                    "dtype": "float32",
                }
                with rasterio.open(hyde_path(year), "w", **profile) as dst:
                    dst.write(src.read(1).astype("float32"), 1)
            asc.unlink()


def load_names() -> dict[str, list[dict]]:
    """CShapes name -> rules in date order: the first rule whose `before`
    year is after the snapshot (or blank) applies."""
    rules: dict[str, list[dict]] = {}
    with open(DATA_DIR / "history_names.csv", newline="") as f:
        for row in csv.DictReader(f):
            rules.setdefault(row["cshapes_name"], []).append(row)
    return rules


def era_name(rules: dict[str, list[dict]], cshapes_name: str, year: int) -> tuple[str, str | None]:
    for rule in rules.get(cshapes_name, []):
        if not rule["before"] or year < int(rule["before"]):
            return rule["name"], rule["today"] or None
    return cshapes_name, None


def alive_on(props: dict, year: int) -> bool:
    start = (props["gwsyear"], props["gwsmonth"], props["gwsday"])
    end = (props["gweyear"], props["gwemonth"], props["gweday"])
    return start <= (year, 1, 1) <= end


def _round(coords):
    if isinstance(coords[0], (int, float)):
        return [round(c, DIGITS) for c in coords]
    return [_round(c) for c in coords]


def clean_geometry(geometry: dict) -> dict:
    """Valid, simplified, and wound clockwise: CShapes follows RFC 7946
    (counterclockwise), but d3-geo reads that as everything *outside* the shape."""
    geom = polygonal(shape(geometry))
    geom = polygonal(geom.simplify(SIMPLIFY_DEG, preserve_topology=True))
    parts = [orient(p, sign=-1.0) for p in getattr(geom, "geoms", [geom])]
    simple = mapping(parts[0] if len(parts) == 1 else MultiPolygon(parts))
    return {"type": simple["type"], "coordinates": _round(simple["coordinates"])}


class ContinentFinder:
    """A historical unit's catalog continent: the continent of the present-day
    country with the same name if there is one (so Turkey stays in Asia, as in
    the present catalog), otherwise the continent its capital is in."""

    def __init__(self):
        with open(DATA_DIR / "countries.csv", newline="") as f:
            self.by_name = {row["name"]: row["continent"] for row in csv.DictReader(f)}
        outlines = json.loads((DATA_DIR / "borders" / "continents.geojson").read_text())["features"]
        self.shapes = {f["properties"]["name"]: shape(f["geometry"]) for f in outlines}
        self.prepared = {name: prep(s) for name, s in self.shapes.items()}

    def __call__(self, names: list[str | None], capital: Point) -> str:
        for name in names:
            if name in self.by_name:
                return self.by_name[name]
        for continent, s in self.prepared.items():
            if s.contains(capital):
                return continent
        return min(self.shapes, key=lambda c: self.shapes[c].distance(capital))


def main() -> None:
    ensure_inputs()
    cshapes = json.loads(CSHAPES_PATH.read_text())["features"]
    rules = load_names()
    continent_of = ContinentFinder()
    borders: dict[str, dict] = {}
    years: dict[str, dict] = {}

    for year in YEARS:
        density_dir = OUT_DIR / "density" / str(year)
        density_dir.mkdir(parents=True, exist_ok=True)
        for old in density_dir.glob("*.json"):
            old.unlink()

        entries: dict[str, dict] = {}
        skipped = []
        with rasterio.open(hyde_path(year)) as src:
            for feature in cshapes:
                props = feature["properties"]
                if not alive_on(props, year):
                    continue
                name, today = era_name(rules, props["cntry_name"], year)
                key = f"{props['gwcode']}-{props['gwsyear']}-{props['gwsmonth']:02}-{props['gwsday']:02}"
                if key not in borders:
                    borders[key] = clean_geometry(feature["geometry"])
                computed = center_of_mass(src, {"geometry": borders[key]}, min_sigma_km=HYDE_CELL_KM / 2)
                if computed is None:
                    skipped.append(name)
                    continue
                answer, density = computed
                territory_id = _slug(name)
                if territory_id in entries:
                    raise ValueError(f"{year}: two territories named {name!r}")
                capital = Point(props["caplong"], props["caplat"])
                entries[territory_id] = {
                    "name": name,
                    "today": today,
                    "continent": continent_of([today, name], capital),
                    "border": key,
                    **answer,
                    # CShapes' area comes from the full-detail border, which
                    # small places need: a HYDE cell is ~85 km².
                    "area_km2": round(props["area"]),
                }
                (density_dir / f"{territory_id}.json").write_text(json.dumps(density) + "\n")

            for continent in CONTINENT_NAMES:
                territory_id = f"continent-{_slug(continent)}"
                answer, density = center_of_mass(src, get_shape(territory_id), min_sigma_km=HYDE_CELL_KM / 2)
                entries[territory_id] = {"name": continent, "today": None, "continent": None, "border": None, **answer}
                (density_dir / f"{territory_id}.json").write_text(json.dumps(density) + "\n")

        years[str(year)] = dict(sorted(entries.items()))
        people = sum(e["population"] for i, e in entries.items() if not i.startswith("continent-"))
        print(f"{year}: {len(entries) - len(CONTINENT_NAMES)} territories, {people / 1e9:.2f} billion people")
        if skipped:
            print(f"  skipped (no population): {', '.join(skipped)}")

    used = {e["border"] for entries in years.values() for e in entries.values()}
    (OUT_DIR / "borders.geojson").write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "features": [
                    {"type": "Feature", "properties": {"key": key}, "geometry": geometry}
                    for key, geometry in sorted(borders.items())
                    if key in used
                ],
            }
        )
        + "\n"
    )
    (OUT_DIR / "answers.json").write_text(
        json.dumps(
            {
                "source": "Borders: CShapes 2.0 (ETH Zürich). Population: HYDE 3.2.1, 5 arc-minute (PBL / Utrecht University, CC0).",
                "years": years,
            },
            indent=1,
            ensure_ascii=False,
        )
        + "\n"
    )
    print(f"Wrote {OUT_DIR.relative_to(Path(__file__).parent)}/: {len(YEARS)} years, {len(used)} borders")


if __name__ == "__main__":
    main()
