#!/usr/bin/env python3
"""Download World Bank country series used by region-map reels.

Writes backend/data/regions/income.json and population.json.
Country ids match the playable territory slugs.
"""

from __future__ import annotations

import csv
import json
import re
import unicodedata
import urllib.request
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"
OUT = DATA / "regions"

# World Bank name -> our countries.csv name, when the two disagree.
ALIASES = {
    "Bahamas, The": "Bahamas",
    "Bolivia": "Bolivia",
    "Brunei Darussalam": "Brunei",
    "Cabo Verde": "Cabo Verde",
    "Congo, Dem. Rep.": "Democratic Republic of the Congo",
    "Congo, Rep.": "Congo",
    "Cote d'Ivoire": "Côte d'Ivoire",
    "Czechia": "Czechia",
    "Egypt, Arab Rep.": "Egypt",
    "Gambia, The": "Gambia",
    "Hong Kong SAR, China": "Hong Kong",
    "Iran, Islamic Rep.": "Iran",
    "Korea, Dem. People's Rep.": "North Korea",
    "Korea, Rep.": "South Korea",
    "Kyrgyz Republic": "Kyrgyzstan",
    "Lao PDR": "Laos",
    "Macao SAR, China": "Macao",
    "Micronesia, Fed. Sts.": "Micronesia",
    "Russian Federation": "Russia",
    "Slovak Republic": "Slovakia",
    "Somalia, Fed. Rep.": "Somalia",
    "St. Kitts and Nevis": "Saint Kitts and Nevis",
    "St. Lucia": "Saint Lucia",
    "St. Vincent and the Grenadines": "Saint Vincent and the Grenadines",
    "Syrian Arab Republic": "Syria",
    "Naoero": "Nauru",
    "Puerto Rico (US)": "Puerto Rico",
    "Turkiye": "Turkey",
    "Türkiye": "Turkey",
    "United States": "United States",
    "Venezuela, RB": "Venezuela",
    "Viet Nam": "Vietnam",
    "Yemen, Rep.": "Yemen",
    "West Bank and Gaza": "Palestine",
    "Timor-Leste": "Timor-Leste",
    "Eswatini": "Eswatini",
    "North Macedonia": "North Macedonia",
}

INDICATORS = {
    "income": "NY.GDP.PCAP.PP.KD",
    "population": "SP.POP.TOTL",
}

# BEA SAINC1 line codes for state income and population.
BEA_LINES = {"us-income": "3", "us-population": "2"}


def slug(name: str) -> str:
    text = unicodedata.normalize("NFKD", name)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = text.lower().replace("&", " and ")
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def fetch_json(url: str) -> object:
    req = urllib.request.Request(url, headers={"User-Agent": "countries-com-region-build"})
    with urllib.request.urlopen(req, timeout=120) as res:
        return json.loads(res.read().decode())


def country_index() -> dict[str, str]:
    """Normalized country name -> territory id."""
    out: dict[str, str] = {}
    with open(DATA / "countries.csv", newline="") as f:
        for row in csv.DictReader(f):
            tid = slug(row["name"])
            out[slug(row["name"])] = tid
            out[slug(row["atlas_name"])] = tid
    return out


def series_for(indicator: str, names: dict[str, str]) -> dict:
    url = (
        "https://api.worldbank.org/v2/country/all/indicator/"
        f"{indicator}?format=json&per_page=20000&date=1990:2025"
    )
    payload = fetch_json(url)
    if not isinstance(payload, list) or len(payload) < 2 or not payload[1]:
        raise SystemExit(f"World Bank returned no rows for {indicator}")
    by_id: dict[str, dict[str, float]] = {}
    unmatched: set[str] = set()
    for row in payload[1]:
        if row.get("value") is None:
            continue
        iso = row.get("countryiso3code") or ""
        if len(iso) != 3:
            continue
        raw_name = (row.get("country") or {}).get("value") or ""
        lookup = ALIASES.get(raw_name, raw_name)
        tid = names.get(slug(lookup))
        if not tid:
            unmatched.add(raw_name)
            continue
        by_id.setdefault(tid, {})[str(row["date"])] = float(row["value"])
    years = sorted({int(year) for series in by_id.values() for year in series})
    return {
        "indicator": indicator,
        "years": years,
        "series": by_id,
        "unmatched": sorted(unmatched),
    }


def write_series(key: str, data: dict) -> None:
    unmatched = data.pop("unmatched", None)
    path = OUT / f"{key}.json"
    path.write_text(json.dumps(data, separators=(",", ":")) + "\n")
    print(f"{key}: {len(data['series'])} places, {data['years'][0]}-{data['years'][-1]} -> {path}")
    if unmatched:
        print(f"  unmatched source names: {len(unmatched)}")


def us_series() -> dict[str, dict]:
    import csv
    import io
    import zipfile

    req = urllib.request.Request(
        "https://apps.bea.gov/regional/zip/SAINC.zip",
        headers={"User-Agent": "countries-com-region-build"},
    )
    with urllib.request.urlopen(req, timeout=120) as res:
        blob = res.read()
    with zipfile.ZipFile(io.BytesIO(blob)) as zf:
        text = zf.read("SAINC1__ALL_AREAS_1929_2025.csv").decode("latin1")
    rows = list(csv.DictReader(io.StringIO(text)))
    # State ids follow territories.py: us-<slug of the Census name>.
    from territories import TERRITORIES

    state_ids = {}

    for place in TERRITORIES:
        if place.source == "states":
            state_ids[place.name] = place.id

    out: dict[str, dict] = {}
    for key, line in BEA_LINES.items():
        series: dict[str, dict[str, float]] = {}
        years: set[int] = set()
        unmatched: set[str] = set()
        for row in rows:
            if (row.get("LineCode") or "").strip() != line:
                continue
            name = (row.get("GeoName") or "").strip().rstrip("*").strip()
            tid = state_ids.get(name)
            if not tid:
                if name and name != "United States" and (row.get("GeoFIPS") or "").endswith("000"):
                    unmatched.add(name)
                continue
            values = {}
            for year in range(1990, 2026):
                raw = (row.get(str(year)) or "").strip()
                if not raw or raw in {"(NA)", "(NM)", "(L)"}:
                    continue
                try:
                    values[str(year)] = float(raw)
                except ValueError:
                    continue
                years.add(year)
            if values:
                series[tid] = values
        out[key] = {
            "indicator": f"BEA SAINC1 line {line}",
            "years": sorted(years),
            "series": series,
            "unmatched": sorted(unmatched),
        }
    return out


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    names = country_index()
    for key, indicator in INDICATORS.items():
        write_series(key, series_for(indicator, names))
    for key, data in us_series().items():
        write_series(key, data)


if __name__ == "__main__":
    main()
