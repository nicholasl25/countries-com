"""Temperature and precipitation change timelines for the local reel studio.

Uses CRU TS 4.09 monthly grids (0.5°), aggregated to 10-year means.
Elevation has no change series because the terrain does not move.
"""

from __future__ import annotations

import gzip
import shutil
import urllib.request
from pathlib import Path

import sys

_BACKEND = Path(__file__).resolve().parents[2] / "backend"
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

import history
from layers import _cache_path, _encode, _load_cached_arrays, _masks, _save_arrays, _shape_for

DATA_DIR = _BACKEND / "data"
CRU_DIR = DATA_DIR / "raw" / "cru"
CRU_BASE = "https://crudata.uea.ac.uk/cru/data/hrg/cru_ts_4.09/cruts.2503051245.v4.09"
CRU_SPANS = (
    "1901.1910",
    "1911.1920",
    "1921.1930",
    "1931.1940",
    "1941.1950",
    "1951.1960",
    "1961.1970",
    "1971.1980",
    "1981.1990",
    "1991.2000",
    "2001.2010",
    "2011.2020",
    "2021.2024",
)
# Decade labels used as reel years. 2024 is the last CRU year.
CLIMATE_YEARS = [1910, 1920, 1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020, 2024]
KIND_META = {
    "temp": {
        "var": "tmp",
        "unit": "°C",
        "label": "Temperature",
        "note": "CRU TS 4.09 10-year mean annual temperature, 1901-2024.",
        "threshold": 0.05,
    },
    "precip": {
        "var": "pre",
        "unit": "mm",
        "label": "Precipitation",
        "note": "CRU TS 4.09 10-year mean annual precipitation, 1901-2024.",
        "threshold": 5.0,
    },
}


def _decade_window(year: int) -> tuple[int, int]:
    if year >= 2024:
        return 2015, 2024
    return year - 9, year


def _gz_path(var: str, span: str) -> Path:
    return CRU_DIR / f"cru_ts4.09.{span}.{var}.dat.nc.gz"


def _nc_path(var: str, span: str) -> Path:
    return CRU_DIR / f"cru_ts4.09.{span}.{var}.dat.nc"


def ensure_cru(var: str | None = None) -> None:
    CRU_DIR.mkdir(parents=True, exist_ok=True)
    variables = (var,) if var in ("tmp", "pre") else ("tmp", "pre")
    for var in variables:
        for span in CRU_SPANS:
            gz = _gz_path(var, span)
            nc = _nc_path(var, span)
            if nc.exists() and nc.stat().st_size > 1_000_000:
                continue
            if not gz.exists() or gz.stat().st_size < 1_000_000:
                url = f"{CRU_BASE}/{var}/{gz.name}"
                tmp = gz.with_suffix(gz.suffix + ".part")
                print(f"Downloading {url}...", flush=True)
                urllib.request.urlretrieve(url, tmp)
                tmp.replace(gz)
            print(f"Unpacking {gz.name}...", flush=True)
            with gzip.open(gz, "rb") as src, nc.open("wb") as dst:
                shutil.copyfileobj(src, dst)


def _annual_stack(var: str):
    """Return (years, lats, lons, annual[year, lat, lon])."""
    import netCDF4
    import numpy as np

    ensure_cru(var)
    years: list[int] = []
    annual_rows = []
    lats = lons = None
    for span in CRU_SPANS:
        path = _nc_path(var, span)
        with netCDF4.Dataset(path) as ds:
            if lats is None:
                lats = np.array(ds.variables["lat"][:], dtype=np.float64)
                lons = np.array(ds.variables["lon"][:], dtype=np.float64)
            time = ds.variables["time"]
            dates = netCDF4.num2date(time[:], time.units, getattr(time, "calendar", "standard"))
            data = np.array(ds.variables[var][:], dtype=np.float64)
            fill = getattr(ds.variables[var], "_FillValue", None)
            if fill is not None:
                data = np.where(data == fill, np.nan, data)
            data = np.where(np.isfinite(data) & (data > -1.0e3), data, np.nan)
        by_year: dict[int, list] = {}
        for i, dt in enumerate(dates):
            by_year.setdefault(int(dt.year), []).append(data[i])
        for year in sorted(by_year):
            months = by_year[year]
            if len(months) < 12:
                continue
            stack = np.stack(months, axis=0)
            if var == "tmp":
                annual_rows.append(np.nanmean(stack, axis=0))
            else:
                annual_rows.append(np.nansum(stack, axis=0))
            years.append(year)
    return np.asarray(years), lats, lons, np.stack(annual_rows, axis=0)


def _decade_grids(kind: str):
    import numpy as np

    meta = KIND_META[kind]
    cache = CRU_DIR / f"decade_{kind}.npz"
    if cache.is_file():
        with np.load(cache) as data:
            return (
                [int(y) for y in data["years"]],
                data["lats"],
                data["lons"],
                data["grids"],
            )
    years, lats, lons, annual = _annual_stack(meta["var"])
    out_years = []
    grids = []
    for year in CLIMATE_YEARS:
        lo, hi = _decade_window(year)
        sel = (years >= lo) & (years <= hi)
        if sel.sum() < 5:
            continue
        grids.append(np.nanmean(annual[sel], axis=0))
        out_years.append(year)
    grids_arr = np.stack(grids, axis=0)
    np.savez_compressed(cache, years=np.asarray(out_years), lats=lats, lons=lons, grids=grids_arr)
    return out_years, lats, lons, grids_arr


def _sample_climate(grid, lats, lons, spec: dict):
    """Bilinear sample of a CRU lat/lon field onto a reel grid."""
    import numpy as np

    w, s, e, n = spec["west"], spec["south"], spec["east"], spec["north"]
    cols, rows = spec["width"], spec["height"]
    dst_lons = w + (np.arange(cols) + 0.5) / cols * (e - w)
    dst_lats = n - (np.arange(rows) + 0.5) / rows * (n - s)
    # CRU lon is typically -179.75..179.75; wrap destination lons into that range.
    lon_min = float(np.min(lons))
    lon_span = float(np.max(lons) - lon_min)
    query_lons = ((dst_lons - lon_min) % 360.0) + lon_min
    if lon_span < 359:
        query_lons = np.clip(query_lons, float(np.min(lons)), float(np.max(lons)))

    lat_asc = lats[0] < lats[-1]
    lat_axis = lats if lat_asc else lats[::-1]
    field = grid if lat_asc else grid[::-1, :]

    def interp_axis(axis, values):
        idx = np.interp(values, axis, np.arange(axis.size))
        i0 = np.clip(np.floor(idx).astype(np.int32), 0, axis.size - 1)
        i1 = np.clip(i0 + 1, 0, axis.size - 1)
        t = idx - i0
        return i0, i1, t

    r0, r1, rt = interp_axis(lat_axis, dst_lats)
    c0, c1, ct = interp_axis(lons, query_lons)
    v00 = field[r0[:, None], c0[None, :]]
    v01 = field[r0[:, None], c1[None, :]]
    v10 = field[r1[:, None], c0[None, :]]
    v11 = field[r1[:, None], c1[None, :]]
    top = v00 * (1 - ct)[None, :] + v01 * ct[None, :]
    bot = v10 * (1 - ct)[None, :] + v11 * ct[None, :]
    out = top * (1 - rt)[:, None] + bot * rt[:, None]
    return out.astype(np.float32)


def climate_frames(territory_id: str, kind: str = "temp", mainland: bool = False) -> list[dict]:
    years, _, _, _ = _decade_grids(kind)
    frames = []
    for year in years:
        found = _shape_for(territory_id, year, mainland)
        if found is None:
            continue
        shape, name = found
        frames.append({"year": year, "name": name, "shape": shape})
    return frames


def climate_change_timeline(
    territory_id: str,
    kind: str,
    from_year: int | None = None,
    to_year: int | None = None,
    mode: str = "cumulative",
    mainland: bool = False,
) -> dict | None:
    import numpy as np

    if kind not in KIND_META:
        return None
    meta = KIND_META[kind]
    years, lats, lons, decade = _decade_grids(kind)
    year_index = {year: i for i, year in enumerate(years)}

    frames = climate_frames(territory_id, kind, mainland)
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
        cache = _cache_path(territory_id, f"cl_{kind}_{year}", specs)
        cached = _load_cached_arrays(cache, len(specs))
        if cached is None:
            grid = decade[year_index[year]]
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
        scale_max = max(float(np.percentile(np.concatenate(abs_samples), 99.0)), 0.1 if kind == "temp" else 10.0)
    else:
        scale_max = 1.0 if kind == "temp" else 50.0

    out_frames = []
    for base_frame, cur_frame, base_grids, cur_grids, diffs in pairs:
        masks = _masks(cur_frame["shape"], specs, shifted)
        encoded = []
        rose = fell = total = 0
        base_vals = []
        cur_vals = []
        thresh = meta["threshold"]
        for spec, g0, g1, diff, inside in zip(specs, base_grids, cur_grids, diffs, masks):
            valid = inside & np.isfinite(diff)
            norm = np.clip(diff / scale_max, -1.0, 1.0)
            vals = np.where(valid, np.clip(np.round(128.0 + norm * 127.0), 1, 255), 0).astype(np.uint8)
            encoded.append(_encode(spec, vals))
            total += int(valid.sum())
            rose += int((valid & (diff > thresh)).sum())
            fell += int((valid & (diff < -thresh)).sum())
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
                "fromMean": round(from_mean, 2),
                "toMean": round(to_mean, 2),
                "delta": round(delta, 2),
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
        "kind": kind,
        "unit": meta["unit"],
        "label": meta["label"],
        "scaleMax": round(scale_max, 2),
        "frames": out_frames,
        "note": meta["note"],
        "years": [f["year"] for f, _ in loaded],
    }
