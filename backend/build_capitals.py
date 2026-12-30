"""Build `data/capitals.json` from Natural Earth populated places.

Playable set: countries, US states, Canadian provinces, UK nations.
Continents are skipped. South Africa and Bolivia keep every official capital.

    backend/.venv/bin/python build_capitals.py
"""

from __future__ import annotations

import csv
import json
import struct
import urllib.request
import zipfile
from pathlib import Path

from territories import TERRITORIES

DATA_DIR = Path(__file__).parent / "data"
RAW_DIR = DATA_DIR / "raw" / "ne-places"
OUT_PATH = DATA_DIR / "capitals.json"
NE_URL = "https://naciscdn.org/naturalearth/10m/cultural/ne_10m_populated_places.zip"
DBF_NAME = "ne_10m_populated_places.dbf"

# countries.csv name / atlas_name -> Natural Earth ADM0NAME
NE_NAMES = {
    "Bahamas": "The Bahamas",
    "Cabo Verde": "Cape Verde",
    "Congo": "Congo (Brazzaville)",
    "Côte d'Ivoire": "Ivory Coast",
    "Democratic Republic of the Congo": "Congo (Kinshasa)",
    "Gambia": "The Gambia",
    "Guinea-Bissau": "Guinea Bissau",
    "Hong Kong": "Hong Kong S.A.R.",
    "Macao": "Macau S.A.R",
    "Micronesia": "Federated States of Micronesia",
    "São Tomé and Principe": "Sao Tome and Principe",
    "Timor-Leste": "East Timor",
    "United States": "United States of America",
    "United States of America": "United States of America",
    "eSwatini": "eSwatini",
    "Eswatini": "eSwatini",
}

# Official single capital when Natural Earth lists more than one Admin-0 seat.
PREFERRED = {
    "netherlands": "Amsterdam",
    "sri-lanka": "Sri Jayawardenepura Kotte",
    "tanzania": "Dodoma",
    "malaysia": "Kuala Lumpur",
    "benin": "Porto-Novo",
    "cote-d-ivoire": "Yamoussoukro",
    "myanmar": "Naypyidaw",
    "israel": "Jerusalem",
    "nigeria": "Abuja",
    "chile": "Santiago",
    "japan": "Tokyo",
    "philippines": "Manila",
    "morocco": "Rabat",
    "eswatini": "Mbabane",
}

# Score against whichever official capital is closer.
MULTI = {
    "south-africa": ("Pretoria", "Cape Town", "Bloemfontein"),
    "bolivia": ("Sucre", "La Paz"),
}

# Places Natural Earth 10m populated places does not mark as a capital.
MANUAL = {
    "nauru": [{"name": "Yaren", "lat": -0.5477, "lon": 166.9209}],
    "northern-cyprus": [{"name": "North Nicosia", "lat": 35.1856, "lon": 33.3823}],
    "somaliland": [{"name": "Hargeisa", "lat": 9.5616, "lon": 44.0650}],
    "western-sahara": [{"name": "Laayoune", "lat": 27.1500, "lon": -13.2000}],
    "palestine": [{"name": "Ramallah", "lat": 31.9038, "lon": 35.2034}],
}

UK_CAPITALS = {
    "uk-england": "London",
    "uk-scotland": "Edinburgh",
    "uk-wales": "Cardiff",
    "uk-northern-ireland": "Belfast",
}


def read_dbf(path: Path) -> list[dict]:
    data = path.read_bytes()
    nrec = struct.unpack_from("<I", data, 4)[0]
    hlen = struct.unpack_from("<H", data, 8)[0]
    rlen = struct.unpack_from("<H", data, 10)[0]
    fields: list[tuple[str, str, int]] = []
    off = 32
    while data[off] != 0x0D:
        name = data[off : off + 11].split(b"\x00", 1)[0].decode("ascii")
        typ = chr(data[off + 11])
        size = data[off + 16]
        fields.append((name, typ, size))
        off += 32
    recs = []
    pos = hlen
    for _ in range(nrec):
        rec = data[pos : pos + rlen]
        pos += rlen
        if rec[0:1] == b"*":
            continue
        vals: dict = {}
        o = 1
        for name, typ, size in fields:
            raw = rec[o : o + size]
            o += size
            s = raw.decode("utf-8", "replace").strip()
            if typ in ("N", "F") and s:
                try:
                    s = float(s) if "." in s else int(s)
                except ValueError:
                    pass
            vals[name] = s
        recs.append(vals)
    return recs


def ensure_dbf() -> Path:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    dbf = RAW_DIR / DBF_NAME
    if dbf.exists():
        return dbf
    zpath = RAW_DIR / "ne_10m_populated_places.zip"
    if not zpath.exists():
        print(f"Downloading {NE_URL}")
        urllib.request.urlretrieve(NE_URL, zpath)
    with zipfile.ZipFile(zpath) as zf:
        zf.extract(DBF_NAME, RAW_DIR)
    return dbf


def population_of(rec: dict | None) -> int | None:
    if not rec:
        return None
    for key in ("POP_MAX", "POP_MIN"):
        raw = rec.get(key)
        try:
            pop = int(raw)
        except (TypeError, ValueError):
            continue
        if pop > 0:
            return pop
    return None


def point(rec: dict) -> dict:
    name = rec.get("NAME_EN") or rec.get("NAME")
    out = {"name": str(name), "lat": float(rec["LATITUDE"]), "lon": float(rec["LONGITUDE"])}
    pop = population_of(rec)
    if pop is not None:
        out["population"] = pop
    return out


def find_named(recs: list[dict], name: str, adm0: str | None = None) -> dict | None:
    hits = [
        r
        for r in recs
        if str(r.get("NAME")) == name or str(r.get("NAME_EN")) == name or str(r.get("NAMEASCII")) == name
    ]
    if adm0:
        scoped = [r for r in hits if r.get("ADM0NAME") == adm0]
        if scoped:
            hits = scoped
    return hits[0] if hits else None


def country_capitals(recs: list[dict], territory_id: str, name: str, atlas: str) -> list[dict]:
    if territory_id in MANUAL:
        out = []
        for item in MANUAL[territory_id]:
            rec = find_named(recs, item["name"])
            row = dict(item)
            pop = population_of(rec)
            if pop is not None:
                row["population"] = pop
            out.append(row)
        return out
    if territory_id in MULTI:
        adm0 = NE_NAMES.get(name) or NE_NAMES.get(atlas) or atlas
        out = []
        for city in MULTI[territory_id]:
            rec = find_named(recs, city, adm0) or find_named(recs, city)
            if rec is None:
                raise SystemExit(f"Missing multi-capital {city} for {territory_id}")
            out.append(point(rec))
        return out

    keys = []
    for raw in (name, atlas):
        keys.append(raw)
        if raw in NE_NAMES:
            keys.append(NE_NAMES[raw])
    keys = list(dict.fromkeys(keys))

    preferred = PREFERRED.get(territory_id)
    if preferred:
        for key in keys:
            rec = find_named(recs, preferred, key)
            if rec:
                return [point(rec)]
        rec = find_named(recs, preferred)
        if rec:
            return [point(rec)]
        raise SystemExit(f"Preferred capital {preferred} not found for {territory_id}")

    capital_classes = ("Admin-0 capital", "Admin-0 region capital")
    hits = [
        r
        for r in recs
        if r.get("ADM0NAME") in keys and r.get("FEATURECLA") in capital_classes
    ]
    # Prefer a single Admin-0 capital over extras Natural Earth also tagged.
    primary = [r for r in hits if r.get("FEATURECLA") == "Admin-0 capital"]
    if len(primary) == 1:
        return [point(primary[0])]
    if len(primary) > 1:
        # Keep the seat Natural Earth marks as the national capital flag.
        flagged = [r for r in primary if r.get("ADM0CAP") == 1]
        if len(flagged) == 1:
            return [point(flagged[0])]
        names = [r.get("NAME") for r in primary]
        raise SystemExit(f"{territory_id}: multiple Admin-0 capitals {names}")
    region = [r for r in hits if r.get("FEATURECLA") == "Admin-0 region capital"]
    if len(region) == 1:
        return [point(region[0])]
    if region:
        return [point(region[0])]
    # Dependent territories (Puerto Rico, etc.) are tagged as Admin-1 capitals.
    admin1 = [
        r
        for r in recs
        if r.get("ADM0NAME") in keys and r.get("FEATURECLA") == "Admin-1 capital" and r.get("ADM0CAP") == 1
    ]
    if len(admin1) == 1:
        return [point(admin1[0])]
    named = [
        r
        for r in recs
        if r.get("ADM0NAME") in keys and r.get("FEATURECLA") == "Admin-1 capital"
    ]
    if len(named) == 1:
        return [point(named[0])]
    raise SystemExit(f"No capital for {territory_id} ({name} / {atlas})")


def main() -> None:
    recs = read_dbf(ensure_dbf())
    atlas_by_name = {}
    with open(DATA_DIR / "countries.csv", newline="") as f:
        for row in csv.DictReader(f):
            atlas_by_name[row["name"]] = row["atlas_name"]

    capitals: dict[str, dict] = {}
    missing: list[str] = []
    for t in TERRITORIES:
        if t.source == "continent":
            continue
        try:
            if t.source == "countries":
                pts = country_capitals(recs, t.id, t.name, atlas_by_name.get(t.name, t.atlas_name))
            elif t.source == "states":
                hits = [
                    r
                    for r in recs
                    if r.get("ADM0_A3") == "USA"
                    and r.get("FEATURECLA") == "Admin-1 capital"
                    and r.get("ADM1NAME") == t.name
                ]
                if len(hits) != 1:
                    raise SystemExit(f"US state {t.id}: {len(hits)} capitals")
                pts = [point(hits[0])]
            elif t.source == "canada":
                hits = [
                    r
                    for r in recs
                    if r.get("ADM0_A3") == "CAN"
                    and r.get("FEATURECLA") == "Admin-1 capital"
                    and r.get("ADM1NAME") in (t.name, t.atlas_name, "Québec" if t.id == "ca-quebec" else t.name)
                ]
                if not hits:
                    raise SystemExit(f"Canada {t.id}: no capital")
                pts = [point(hits[0])]
            elif t.source == "uk":
                city = UK_CAPITALS[t.id]
                rec = find_named(recs, city, "United Kingdom") or find_named(recs, city)
                if rec is None:
                    raise SystemExit(f"UK {t.id}: {city} not found")
                pts = [point(rec)]
            else:
                continue
        except SystemExit as err:
            missing.append(str(err))
            continue
        capitals[t.id] = {
            "name": pts[0]["name"] if len(pts) == 1 else " / ".join(p["name"] for p in pts),
            "points": pts,
        }

    if missing:
        raise SystemExit("Capital build failed:\n  " + "\n  ".join(missing))

    playable = [t for t in TERRITORIES if t.source != "continent"]
    if len(capitals) != len(playable):
        raise SystemExit(f"Expected {len(playable)} capitals, got {len(capitals)}")

    OUT_PATH.write_text(json.dumps({"source": "Natural Earth 1:10m populated places", "capitals": capitals}, indent=2) + "\n")
    print(f"Wrote {len(capitals)} capitals to {OUT_PATH}")


if __name__ == "__main__":
    main()
