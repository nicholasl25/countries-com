"""Land-use, urban/rural, elevation, and climate grids for the local reel studio."""

from __future__ import annotations

import base64
import hashlib
import json
import math
import threading
from pathlib import Path

import sys

_BACKEND = Path(__file__).resolve().parents[2] / "backend"
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

import history
from fetch_layers import (
    ETOPO_PATH,
    chelsa_path,
    ensure_hyde_layers,
    hyde33_ready,
    hyde_layer_path,
    layer_years,
)

DATA_DIR = _BACKEND / "data"
CACHE_DIR = DATA_DIR / "raw" / "reel_layers"
_lock = threading.Lock()

LANDUSE_KINDS = ("cropland", "pasture", "rangeland")
# Categorical land-use codes stored in density bytes.
LU_OTHER = 1
LU_CROPLAND = 2
LU_PASTURE = 3
LU_RANGELAND = 4
LU_MIN_KM2 = 0.4


def _shape_for(territory_id: str, year: int, mainland: bool = False) -> tuple[dict, str] | None:
    from daily_schedule import ANSWERS
    from territories import TERRITORIES_BY_ID, get_shape
    from clip import clip_shape, wants_mainland

    found: tuple[dict, str] | None = None
    if year in history.SNAPSHOTS and territory_id in history.SNAPSHOTS[year]:
        e = history.entry(year, territory_id)
        found = history.get_shape_on(year, territory_id), e["name"]
    else:
        territory = TERRITORIES_BY_ID.get(territory_id)
        if territory is not None and territory_id in ANSWERS:
            found = get_shape(territory_id), territory.name
        else:
            for y in reversed(history.YEARS):
                if y <= year and history.entry(y, territory_id):
                    e = history.entry(y, territory_id)
                    found = history.get_shape_on(y, territory_id), e["name"]
                    break
    if found is None:
        return None
    shape, name = found
    if wants_mainland(territory_id, mainland):
        shape = clip_shape(shape)
    return shape, name


def layer_frames(territory_id: str, mainland: bool = False) -> list[dict]:
    frames = []
    for year in layer_years():
        found = _shape_for(territory_id, year, mainland)
        if found is None:
            continue
        shape, name = found
        frames.append({"year": year, "name": name, "shape": shape})
    return frames


def _encode(spec: dict, values) -> dict:
    return {
        "west": spec["west"],
        "south": spec["south"],
        "east": spec["east"],
        "north": spec["north"],
        "width": spec["width"],
        "height": spec["height"],
        "values": base64.b64encode(values.tobytes()).decode(),
    }


def _read_window(src, west: float, south: float, east: float, north: float):
    """Like compute_com.read_window, but nodata stays NaN instead of 0."""
    import math as _math

    import numpy as np
    from affine import Affine
    from rasterio.windows import Window

    col0, row0 = ~src.transform * (west, north)
    col1, row1 = ~src.transform * (east, south)
    col0, col1 = _math.floor(col0), _math.ceil(col1)
    row0, row1 = max(0, _math.floor(row0)), min(src.height, _math.ceil(row1))

    parts = []
    col = col0
    while col < col1:
        start = col % src.width
        width = min(col1 - col, src.width - start)
        window = Window(start, row0, width, row1 - row0)
        parts.append(src.read(1, window=window, masked=True).astype("float64").filled(np.nan))
        col += width
    if not parts:
        return np.zeros((0, 0), dtype=np.float64), src.transform
    raw = np.hstack(parts)
    return raw, src.transform * Affine.translation(col0, row0)


def _sample_nearest(src, spec: dict):
    """Nearest HYDE cell for each output-grid center. Empty / nodata stay 0."""
    import numpy as np

    w, s, e, n = spec["west"], spec["south"], spec["east"], spec["north"]
    out_cols, out_rows = spec["width"], spec["height"]
    raw, transform = _read_window(src, w, s, e, n)
    rows, cols = raw.shape
    empty = np.zeros((out_rows, out_cols), dtype=np.float32)
    if rows == 0 or cols == 0:
        return empty

    nodata = src.nodata
    vals = raw.astype(np.float64)
    if nodata is not None:
        vals = np.where(vals == nodata, 0.0, vals)
    vals = np.where(np.isfinite(vals) & (vals > 0), vals, 0.0)

    res_lon, res_lat = transform.a, transform.e
    dst_lons = w + (np.arange(out_cols) + 0.5) / out_cols * (e - w)
    dst_lats = n - (np.arange(out_rows) + 0.5) / out_rows * (n - s)
    sc = np.clip(np.floor((dst_lons - transform.c) / res_lon).astype(np.int32), 0, cols - 1)
    sr = np.clip(np.floor((dst_lats - transform.f) / res_lat).astype(np.int32), 0, rows - 1)
    return vals[sr[:, None], sc[None, :]].astype(np.float32)


def _sample_sum(src, spec: dict):
    """Sum raster values onto a fixed output grid (HYDE land use is km², pop is people)."""
    import numpy as np

    w, s, e, n = spec["west"], spec["south"], spec["east"], spec["north"]
    out_cols, out_rows = spec["width"], spec["height"]
    raw, transform = _read_window(src, w, s, e, n)
    rows, cols = raw.shape
    if rows == 0 or cols == 0:
        return np.zeros((out_rows, out_cols), dtype=np.float32)

    nodata = src.nodata
    vals = raw.astype(np.float64)
    if nodata is not None:
        vals = np.where(vals == nodata, 0.0, vals)
    vals = np.where(np.isfinite(vals) & (vals > 0), vals, 0.0)

    res_lon, res_lat = transform.a, transform.e
    src_lons = transform.c + (np.arange(cols) + 0.5) * res_lon
    src_lats = transform.f + (np.arange(rows) + 0.5) * res_lat
    bin_c = np.clip(np.floor((src_lons - w) / (e - w) * out_cols).astype(np.int32), 0, out_cols - 1)
    bin_r = np.clip(np.floor((n - src_lats) / (n - s) * out_rows).astype(np.int32), 0, out_rows - 1)
    flat = (bin_r[:, None] * out_cols + bin_c[None, :]).ravel()
    n_bins = out_rows * out_cols
    summed = np.bincount(flat, weights=vals.ravel(), minlength=n_bins).reshape(out_rows, out_cols)
    return summed.astype(np.float32)


def _sample_mean(src, spec: dict):
    """Mean of valid raster cells on a fixed output grid. Empty bins stay NaN."""
    import numpy as np

    w, s, e, n = spec["west"], spec["south"], spec["east"], spec["north"]
    out_cols, out_rows = spec["width"], spec["height"]
    raw, transform = _read_window(src, w, s, e, n)
    rows, cols = raw.shape
    empty = np.full((out_rows, out_cols), np.nan, dtype=np.float32)
    if rows == 0 or cols == 0:
        return empty

    nodata = src.nodata
    vals = raw.astype(np.float64)
    valid = np.isfinite(vals)
    if nodata is not None:
        valid &= vals != nodata
    scale = float(src.scales[0]) if src.scales and src.scales[0] not in (None, 0) else 1.0
    offset = float(src.offsets[0]) if src.offsets else 0.0
    if scale != 1.0 or offset != 0.0:
        vals = vals * scale + offset
    valid &= vals > -1.0e4

    res_lon, res_lat = transform.a, transform.e

    def nearest() -> np.ndarray:
        dst_lons = w + (np.arange(out_cols) + 0.5) / out_cols * (e - w)
        dst_lats = n - (np.arange(out_rows) + 0.5) / out_rows * (n - s)
        sc = np.clip(np.floor((dst_lons - transform.c) / res_lon).astype(np.int32), 0, cols - 1)
        sr = np.clip(np.floor((dst_lats - transform.f) / res_lat).astype(np.int32), 0, rows - 1)
        sampled = vals[sr[:, None], sc[None, :]]
        ok = valid[sr[:, None], sc[None, :]]
        return np.where(ok, sampled, np.nan).astype(np.float32)

    src_lons = transform.c + (np.arange(cols) + 0.5) * res_lon
    src_lats = transform.f + (np.arange(rows) + 0.5) * res_lat
    bin_c = np.floor((src_lons - w) / (e - w) * out_cols).astype(np.int32)
    bin_r = np.floor((n - src_lats) / (n - s) * out_rows).astype(np.int32)
    if not ((bin_c >= 0) & (bin_c < out_cols)).any() or not ((bin_r >= 0) & (bin_r < out_rows)).any():
        return nearest()

    bin_c = np.clip(bin_c, 0, out_cols - 1)
    bin_r = np.clip(bin_r, 0, out_rows - 1)
    flat = (bin_r[:, None] * out_cols + bin_c[None, :]).ravel()
    n_bins = out_rows * out_cols
    summed = np.bincount(flat, weights=np.where(valid, vals, 0.0).ravel(), minlength=n_bins)
    counts = np.bincount(flat, weights=valid.ravel().astype(np.float64), minlength=n_bins)
    mean = np.divide(summed, counts, out=np.full(n_bins, np.nan), where=counts > 0)
    grid = mean.reshape(out_rows, out_cols).astype(np.float32)
    if np.isfinite(grid).sum() < max(4, grid.size // 20):
        return nearest()
    missing = ~np.isfinite(grid)
    if missing.any():
        filled = nearest()
        grid = np.where(missing, filled, grid)
    return grid


def _masks(shape: dict, specs: list[dict], shifted: bool):
    from affine import Affine
    from rasterio.features import geometry_mask
    from compute_com import shift_east

    geom = shape["geometry"]
    g_use = shift_east(geom) if shifted else geom
    masks = []
    for spec in specs:
        dx = (spec["east"] - spec["west"]) / spec["width"]
        dy = (spec["north"] - spec["south"]) / spec["height"]
        t = Affine(dx, 0.0, spec["west"], 0.0, -dy, spec["north"])
        m = ~geometry_mask([g_use], out_shape=(spec["height"], spec["width"]), transform=t, all_touched=True)
        masks.append(m)
    return masks


def _cache_path(territory_id: str, key: str, specs: list[dict]) -> Path:
    sig = hashlib.sha1(json.dumps(specs, sort_keys=True).encode()).hexdigest()[:12]
    return CACHE_DIR / territory_id / f"{key}_{sig}.npz"


def _load_cached_arrays(path: Path, n: int):
    import numpy as np

    if not path.is_file():
        return None
    try:
        with np.load(path) as data:
            return [data[f"g{i}"] for i in range(n)]
    except Exception:
        return None


def _save_arrays(path: Path, arrays: list) -> None:
    import numpy as np

    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(path, **{f"g{i}": arr for i, arr in enumerate(arrays)})


def _read_hyde(kind: str, year: int, specs: list[dict], sample):
    import rasterio

    path = hyde_layer_path(kind, year)
    if not path.exists():
        return None
    with _lock:
        with rasterio.open(path) as src:
            return [sample(src, spec) for spec in specs]


def _read_hyde_nearest(kind: str, year: int, specs: list[dict]):
    return _read_hyde(kind, year, specs, _sample_nearest)


def _read_hyde_sums(kind: str, year: int, specs: list[dict]):
    return _read_hyde(kind, year, specs, _sample_sum)


def landuse_timeline(
    territory_id: str,
    from_year: int | None = None,
    to_year: int | None = None,
    mainland: bool = False,
) -> dict | None:
    import numpy as np

    if hyde33_ready():
        ensure_hyde_layers()
    frames = layer_frames(territory_id, mainland)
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

    out_frames = []
    for frame in selected:
        year = frame["year"]
        cache = _cache_path(territory_id, f"{'lu33' if hyde33_ready() else 'lu'}_{year}", specs)
        cached = _load_cached_arrays(cache, len(specs) * 6)
        if cached is None:
            nearest_stacks = []
            sum_stacks = []
            missing = False
            for kind in LANDUSE_KINDS:
                nearest = _read_hyde_nearest(kind, year, specs)
                summed = _read_hyde_sums(kind, year, specs)
                if nearest is None or summed is None:
                    missing = True
                    break
                nearest_stacks.append(nearest)
                sum_stacks.append(summed)
            if missing:
                continue
            cached = [arr for group in nearest_stacks for arr in group] + [
                arr for group in sum_stacks for arr in group
            ]
            _save_arrays(cache, cached)
        n = len(specs)
        cropland, pasture, rangeland = cached[0:n], cached[n : 2 * n], cached[2 * n : 3 * n]
        crop_sum, past_sum, range_sum = cached[3 * n : 4 * n], cached[4 * n : 5 * n], cached[5 * n :]
        masks = _masks(frame["shape"], specs, shifted)

        encoded = []
        crop_km2 = past_km2 = range_km2 = other_cells = used_cells = 0.0
        for spec, crop, past, rang, csum, psum, rsum, inside in zip(
            specs, cropland, pasture, rangeland, crop_sum, past_sum, range_sum, masks
        ):
            crop = np.where(inside, crop, 0.0)
            past = np.where(inside, past, 0.0)
            rang = np.where(inside, rang, 0.0)
            stacked = np.stack([crop, past, rang], axis=0)
            peak = stacked.max(axis=0)
            winner = stacked.argmax(axis=0)
            codes = np.zeros(crop.shape, dtype=np.uint8)
            codes[inside] = LU_OTHER
            used = inside & (peak >= LU_MIN_KM2)
            codes[used & (winner == 0)] = LU_CROPLAND
            codes[used & (winner == 1)] = LU_PASTURE
            codes[used & (winner == 2)] = LU_RANGELAND
            encoded.append(_encode(spec, codes))
            crop_km2 += float(np.where(inside, csum, 0.0).sum())
            past_km2 += float(np.where(inside, psum, 0.0).sum())
            range_km2 += float(np.where(inside, rsum, 0.0).sum())
            used_cells += float(inside.sum())
            other_cells += float((inside & ~used).sum())

        total_lu = crop_km2 + past_km2 + range_km2
        out_frames.append(
            {
                "year": year,
                "name": frame["name"],
                "shape": frame["shape"],
                "density": encoded,
                "croplandKm2": round(crop_km2, 1),
                "pastureKm2": round(past_km2, 1),
                "rangelandKm2": round(range_km2, 1),
                "croplandPct": round(crop_km2 / total_lu * 100.0, 1) if total_lu else 0.0,
                "pasturePct": round(past_km2 / total_lu * 100.0, 1) if total_lu else 0.0,
                "rangelandPct": round(range_km2 / total_lu * 100.0, 1) if total_lu else 0.0,
                "otherPct": round(other_cells / used_cells * 100.0, 1) if used_cells else 0.0,
            }
        )

    if len(out_frames) < 2:
        return None
    return {
        "id": territory_id,
        "name": out_frames[-1]["name"],
        "fromYear": out_frames[0]["year"],
        "toYear": out_frames[-1]["year"],
        "kind": "landuse",
        "frames": out_frames,
        "note": f"HYDE land use, {out_frames[0]['year']}-{out_frames[-1]['year']}.",
    }


def urban_timeline(
    territory_id: str,
    from_year: int | None = None,
    to_year: int | None = None,
    mainland: bool = False,
) -> dict | None:
    import numpy as np

    if hyde33_ready():
        ensure_hyde_layers()
    frames = layer_frames(territory_id, mainland)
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

    out_frames = []
    for frame in selected:
        year = frame["year"]
        cache = _cache_path(territory_id, f"{'ur33' if hyde33_ready() else 'ur'}_{year}", specs)
        cached = _load_cached_arrays(cache, len(specs) * 4)
        if cached is None:
            urban_n = _read_hyde_nearest("urbc", year, specs)
            rural_n = _read_hyde_nearest("rurc", year, specs)
            urban_s = _read_hyde_sums("urbc", year, specs)
            rural_s = _read_hyde_sums("rurc", year, specs)
            if urban_n is None or rural_n is None or urban_s is None or rural_s is None:
                continue
            cached = urban_n + rural_n + urban_s + rural_s
            _save_arrays(cache, cached)
        n = len(specs)
        urban, rural = cached[0:n], cached[n : 2 * n]
        urban_sum, rural_sum = cached[2 * n : 3 * n], cached[3 * n :]
        masks = _masks(frame["shape"], specs, shifted)

        encoded = []
        urban_pop = rural_pop = 0.0
        for spec, u, r, us, rs, inside in zip(specs, urban, rural, urban_sum, rural_sum, masks):
            u = np.where(inside, u, 0.0)
            r = np.where(inside, r, 0.0)
            total = u + r
            share = np.divide(u, total, out=np.zeros_like(u), where=total > 0)
            # 0 = no people; 1 = fully rural; 255 = fully urban.
            vals = np.where(total > 0, np.clip(np.round(1.0 + share * 254.0), 1, 255), 0).astype(np.uint8)
            encoded.append(_encode(spec, vals))
            urban_pop += float(np.where(inside, us, 0.0).sum())
            rural_pop += float(np.where(inside, rs, 0.0).sum())

        people = urban_pop + rural_pop
        out_frames.append(
            {
                "year": year,
                "name": frame["name"],
                "shape": frame["shape"],
                "density": encoded,
                "urbanPopulation": int(round(urban_pop)),
                "ruralPopulation": int(round(rural_pop)),
                "urbanPct": round(urban_pop / people * 100.0, 1) if people else 0.0,
                "ruralPct": round(rural_pop / people * 100.0, 1) if people else 0.0,
            }
        )

    if len(out_frames) < 2:
        return None
    return {
        "id": territory_id,
        "name": out_frames[-1]["name"],
        "fromYear": out_frames[0]["year"],
        "toYear": out_frames[-1]["year"],
        "kind": "urban",
        "frames": out_frames,
        "note": f"HYDE urban and rural population, {out_frames[0]['year']}-{out_frames[-1]['year']}.",
    }


def _overlay_source(kind: str) -> tuple[Path, str, float] | None:
    """Return (path, unit, scale) for a static overlay raster."""
    if kind == "elevation":
        if ETOPO_PATH.exists():
            return ETOPO_PATH, "m", 1.0
        return None
    if kind == "temp":
        path = chelsa_path(1)
        if path.exists():
            return path, "°C", 1.0
        return None
    if kind == "precip":
        path = chelsa_path(12)
        if path.exists():
            return path, "mm", 1.0
        return None
    return None


def _year_density(territory_id: str, year: int, source: str | None, specs: list[dict]):
    """Population density (people/km²) aligned to overlay specs."""
    if source == "ghs" or (source is None and year >= history.GHS_FROM):
        path = history.ghs_raster_path(year if year != history.GHS_PRESENT else history.GHS_PRESENT)
        if path is not None:
            return history._aligned_density_cached(territory_id, year, "ghs", path, specs)
    path = history.hyde_raster_path(year)
    if path is not None:
        return history._aligned_density_cached(territory_id, year, "hyde", path, specs)
    if year >= history.GHS_FROM:
        path = history.ghs_raster_path(min(year, history.GHS_PRESENT))
        if path is not None:
            return history._aligned_density_cached(territory_id, year, "ghs", path, specs)
    return None


def _overlay_pop_means(
    territory_id: str,
    kind: str,
    specs: list[dict],
    shifted: bool,
    grids: list,
    scale: float,
    mainland: bool = False,
) -> tuple[float | None, list[dict]]:
    """Area mean plus population-weighted overlay value for each reel year."""
    import numpy as np
    from clip import reel_timeline, wants_mainland

    frames = reel_timeline(territory_id, wants_mainland(territory_id, mainland))
    cache = _cache_path(territory_id, f"ov_{kind}_means", specs)
    if cache.is_file():
        try:
            with np.load(cache, allow_pickle=True) as data:
                area = float(data["area"])
                years = [int(y) for y in data["years"]]
                values = [float(v) for v in data["values"]]
            pop_means = [{"year": y, "value": round(v, 2)} for y, v in zip(years, values)]
            return (None if not math.isfinite(area) else round(area, 2), pop_means)
        except Exception:
            pass

    area_samples = []
    found = _shape_for(territory_id, 2010, mainland) or _shape_for(territory_id, 2025, mainland)
    if found is not None:
        masks = _masks(found[0], specs, shifted)
        for grid, inside in zip(grids, masks):
            vals = (grid * scale)[inside & np.isfinite(grid)]
            if vals.size:
                area_samples.append(vals)
    area_mean = float(np.mean(np.concatenate(area_samples))) if area_samples else float("nan")

    pop_means: list[dict] = []
    years_out: list[int] = []
    values_out: list[float] = []
    for frame in frames:
        year = int(frame["year"])
        dens = _year_density(territory_id, year, frame.get("source"), specs)
        if dens is None:
            continue
        masks = _masks(frame["shape"], specs, shifted)
        weight = 0.0
        total = 0.0
        for overlay, density, inside in zip(grids, dens, masks):
            valid = inside & np.isfinite(overlay) & np.isfinite(density) & (density > 0)
            if not valid.any():
                continue
            w = density[valid].astype(np.float64)
            v = overlay[valid].astype(np.float64) * scale
            weight += float(w.sum())
            total += float((w * v).sum())
        if weight <= 0:
            continue
        value = total / weight
        pop_means.append({"year": year, "value": round(value, 2)})
        years_out.append(year)
        values_out.append(value)

    cache.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(
        cache,
        area=np.float64(area_mean),
        years=np.asarray(years_out, dtype=np.int32),
        values=np.asarray(values_out, dtype=np.float64),
    )
    return (None if not math.isfinite(area_mean) else round(area_mean, 2), pop_means)


def overlay_grids(territory_id: str, kind: str, mainland: bool = False) -> dict | None:
    import numpy as np
    import rasterio

    source = _overlay_source(kind)
    if source is None:
        return None
    path, unit, scale = source
    found = _shape_for(territory_id, 2010, mainland) or _shape_for(
        territory_id, history.YEARS[-1] if history.YEARS else 2010, mainland
    )
    if found is None:
        # Present-day territories (US states) still resolve via ANSWERS.
        found = _shape_for(territory_id, 2025, mainland)
    if found is None:
        return None
    shape, name = found
    shifted, specs = history._cluster_grid_specs([shape])
    if not specs:
        return None

    cache = _cache_path(territory_id, f"ov_{kind}", specs)
    cached = _load_cached_arrays(cache, len(specs))
    if cached is None:
        with _lock:
            with rasterio.open(path) as src:
                cached = [_sample_mean(src, spec) for spec in specs]
        _save_arrays(cache, cached)

    masks = _masks(shape, specs, shifted)
    samples = []
    for grid, inside in zip(cached, masks):
        vals = grid[inside & np.isfinite(grid)]
        if vals.size:
            samples.append(vals)
    if not samples:
        return None
    all_vals = np.concatenate(samples) * scale
    vmin = float(np.nanpercentile(all_vals, 2))
    vmax = float(np.nanpercentile(all_vals, 98))
    if not math.isfinite(vmin) or not math.isfinite(vmax) or vmax <= vmin:
        vmin = float(np.nanmin(all_vals))
        vmax = float(np.nanmax(all_vals))
    if vmax <= vmin:
        vmax = vmin + 1.0

    encoded = []
    for spec, grid, inside in zip(specs, cached, masks):
        scaled = grid * scale
        norm = (scaled - vmin) / (vmax - vmin)
        vals = np.where(
            inside & np.isfinite(scaled),
            np.clip(np.round(1.0 + np.clip(norm, 0, 1) * 254.0), 1, 255),
            0,
        ).astype(np.uint8)
        encoded.append(_encode(spec, vals))

    labels = {
        "elevation": "Elevation",
        "temp": "Temperature",
        "precip": "Precipitation",
    }
    notes = {
        "elevation": "ETOPO 2022 surface elevation.",
        "temp": "CHELSA V2.1 annual mean temperature, 1981-2010.",
        "precip": "CHELSA V2.1 annual precipitation, 1981-2010.",
    }
    area_mean, pop_means = _overlay_pop_means(
        territory_id, kind, specs, shifted, cached, scale, mainland
    )
    return {
        "id": territory_id,
        "name": name,
        "kind": kind,
        "label": labels[kind],
        "unit": unit,
        "min": round(vmin, 1),
        "max": round(vmax, 1),
        "areaMean": area_mean,
        "popMeans": pop_means,
        "density": encoded,
        "note": notes[kind],
    }
