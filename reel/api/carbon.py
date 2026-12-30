"""Fossil CO2 change timelines for the local reel studio.

Uses ODIAC 2025 monthly 1° land emissions, 2000-2024. International aviation
and shipping are left out. Values are tonnes of CO2 per km² per year.
"""

from __future__ import annotations

import urllib.request
import zipfile
from pathlib import Path

import sys

_API = Path(__file__).resolve().parent
_BACKEND = Path(__file__).resolve().parents[2] / "backend"
if str(_API) not in sys.path:
    sys.path.insert(0, str(_API))
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

import history
from climate import _sample_climate
from layers import _cache_path, _encode, _load_cached_arrays, _masks, _save_arrays, _shape_for

DATA_DIR = _BACKEND / "data"
ODIAC_DIR = DATA_DIR / "raw" / "odiac"
ODIAC_ZIP = ODIAC_DIR / "odiac2025_1x1d_allyears.nc.zip"
ODIAC_URL = (
    "https://db.cger.nies.go.jp/nies_data/10.17595/20170411.001/"
    "odiac2025/1deg_ncdf/odiac2025_1x1d_allyears.nc.zip"
)
# Even years keep the reel short. 2024 is the last ODIAC year.
CARBON_YEARS = [2000, 2002, 2004, 2006, 2008, 2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024]
MONTH_DAYS = (31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
# g C / m² equals tonnes C / km². Show the reel in CO2.
C_TO_CO2 = 44.0 / 12.0
UNIT = "t/km²"
NOTE = (
    "ODIAC 2025 fossil CO2 on a 1° grid, 2000-2024. "
    "Green is lower and rust is higher. Aviation and shipping are left out."
)
THRESHOLD = 1.0


def _nc_path(year: int) -> Path:
    return ODIAC_DIR / "1deg_ncdf" / f"odiac2025_1x1d_{year}.nc"


def ensure_odiac() -> None:
    ODIAC_DIR.mkdir(parents=True, exist_ok=True)
    if all(_nc_path(year).is_file() for year in range(2000, 2025)):
        return
    if not ODIAC_ZIP.is_file() or ODIAC_ZIP.stat().st_size < 1_000_000:
        tmp = ODIAC_ZIP.with_suffix(ODIAC_ZIP.suffix + ".part")
        print(f"Downloading {ODIAC_URL}...", flush=True)
        urllib.request.urlretrieve(ODIAC_URL, tmp)
        tmp.replace(ODIAC_ZIP)
    print("Unpacking ODIAC fossil CO2 grids...", flush=True)
    with zipfile.ZipFile(ODIAC_ZIP) as zf:
        zf.extractall(ODIAC_DIR)


def _annual_grid(year: int):
    """Annual land fossil CO2 flux in t CO2 / km²."""
    import netCDF4
    import numpy as np

    path = _nc_path(year)
    with netCDF4.Dataset(path) as ds:
        lats = np.array(ds.variables["lat"][:], dtype=np.float64)
        lons = np.array(ds.variables["lon"][:], dtype=np.float64)
        land = np.array(ds.variables["land"][:], dtype=np.float64)
    land = np.where(np.isfinite(land) & (land > 0), land, 0.0)
    days = np.array(MONTH_DAYS, dtype=np.float64)
    if year % 4 == 0:
        days = days.copy()
        days[1] = 29
    # Monthly means are g C / m² / day. Summing month totals gives g C / m²,
    # which is the same number as tonnes C / km².
    tonnes_c = np.tensordot(days, land, axes=(0, 0))
    return lats, lons, (tonnes_c * C_TO_CO2).astype(np.float32)


def _annual_grids():
    import numpy as np

    cache = ODIAC_DIR / "annual_carbon.npz"
    if cache.is_file():
        with np.load(cache) as data:
            return (
                [int(y) for y in data["years"]],
                data["lats"],
                data["lons"],
                data["grids"],
            )
    ensure_odiac()
    years = []
    grids = []
    lats = lons = None
    for year in CARBON_YEARS:
        grid_lats, grid_lons, grid = _annual_grid(year)
        if lats is None:
            lats, lons = grid_lats, grid_lons
        grids.append(grid)
        years.append(year)
    grids_arr = np.stack(grids, axis=0)
    np.savez_compressed(cache, years=np.asarray(years), lats=lats, lons=lons, grids=grids_arr)
    return years, lats, lons, grids_arr


def carbon_frames(territory_id: str, mainland: bool = False) -> list[dict]:
    years, _, _, _ = _annual_grids()
    frames = []
    for year in years:
        found = _shape_for(territory_id, year, mainland)
        if found is None:
            continue
        shape, name = found
        frames.append({"year": year, "name": name, "shape": shape})
    return frames


def carbon_change_timeline(
    territory_id: str,
    from_year: int | None = None,
    to_year: int | None = None,
    mode: str = "cumulative",
    mainland: bool = False,
) -> dict | None:
    import numpy as np

    years, lats, lons, annual = _annual_grids()
    year_index = {year: i for i, year in enumerate(years)}

    frames = carbon_frames(territory_id, mainland)
    if len(frames) < 2:
        return None
    lo = frames[0]["year"] if from_year is None else from_year
    hi = frames[-1]["year"] if to_year is None else to_year
    if lo > hi:
        lo, hi = hi, lo
    selected = [f for f in frames if lo <= f["year"] <= hi]
    if len(selected) < 2:
        return None

    shifted, specs = history._cluster_grid_specs([f["shape"] for f in frames])
    if not specs:
        return None

    loaded = []
    for frame in selected:
        year = frame["year"]
        if year not in year_index:
            continue
        cache = _cache_path(territory_id, f"carbon_{year}", specs)
        cached = _load_cached_arrays(cache, len(specs))
        if cached is None:
            grid = annual[year_index[year]]
            cached = [_sample_climate(grid, lats, lons, spec) for spec in specs]
            _save_arrays(cache, cached)
        loaded.append((frame, cached))
    if len(loaded) < 2:
        return None

    pairs = []
    abs_samples = []
    for i in range(1, len(loaded)):
        base_frame, base_grids = loaded[0] if mode == "cumulative" else loaded[i - 1]
        cur_frame, cur_grids = loaded[i]
        diffs = []
        for g0, g1 in zip(base_grids, cur_grids):
            diff = g1.astype(np.float32) - g0.astype(np.float32)
            diffs.append(diff)
            finite = np.isfinite(diff)
            if finite.any():
                abs_samples.append(np.abs(diff[finite]))
        pairs.append((base_frame, cur_frame, base_grids, cur_grids, diffs))

    if abs_samples:
        scale_max = max(float(np.percentile(np.concatenate(abs_samples), 99.0)), 5.0)
    else:
        scale_max = 50.0

    out_frames = []
    for base_frame, cur_frame, base_grids, cur_grids, diffs in pairs:
        masks = _masks(cur_frame["shape"], specs, shifted)
        encoded = []
        rose = fell = total = 0
        base_vals = []
        cur_vals = []
        for spec, g0, g1, diff, inside in zip(specs, base_grids, cur_grids, diffs, masks):
            valid = inside & np.isfinite(diff)
            norm = np.clip(diff / scale_max, -1.0, 1.0)
            vals = np.where(valid, np.clip(np.round(128.0 + norm * 127.0), 1, 255), 0).astype(np.uint8)
            encoded.append(_encode(spec, vals))
            total += int(valid.sum())
            rose += int((valid & (diff > THRESHOLD)).sum())
            fell += int((valid & (diff < -THRESHOLD)).sum())
            if valid.any():
                base_vals.append(g0[valid])
                cur_vals.append(g1[valid])
        from_mean = float(np.mean(np.concatenate(base_vals))) if base_vals else 0.0
        to_mean = float(np.mean(np.concatenate(cur_vals))) if cur_vals else 0.0
        delta = to_mean - from_mean
        pct = (delta / abs(from_mean) * 100.0) if abs(from_mean) > 1e-6 else 0.0
        out_frames.append(
            {
                "fromYear": base_frame["year"],
                "toYear": cur_frame["year"],
                "name": cur_frame["name"],
                "fromMean": round(from_mean, 1),
                "toMean": round(to_mean, 1),
                "delta": round(delta, 1),
                "deltaPct": round(pct, 2),
                "rosePct": round(rose / total * 100.0, 1) if total else 0.0,
                "fellPct": round(fell / total * 100.0, 1) if total else 0.0,
                "shape": cur_frame["shape"],
                "change": encoded,
            }
        )

    return {
        "id": territory_id,
        "name": loaded[-1][0]["name"],
        "fromYear": loaded[0][0]["year"],
        "toYear": loaded[-1][0]["year"],
        "mode": mode,
        "kind": "carbon",
        "unit": UNIT,
        "label": "Carbon",
        "scaleMax": round(scale_max, 1),
        "frames": out_frames,
        "note": NOTE,
        "years": [f["year"] for f, _ in loaded],
    }
