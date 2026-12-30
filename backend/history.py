"""Time travel: the catalog on 1 January of a past year (see `build_history.py`).

Each year lists the countries and colonies that existed that day, under the
name they had then, plus the six continents with that year's population.
"""

import json
import math
import threading
from functools import cache
from pathlib import Path

from territories import CONTINENT_NAMES, get_shape

HISTORY_DIR = Path(__file__).parent / "data" / "history"
DATA_DIR = Path(__file__).parent / "data"
GHS_DIR = DATA_DIR / "raw" / "ghs"
GHS_CACHE_DIR = DATA_DIR / "raw" / "reel_ghs"
HYDE_RAW_DIR = DATA_DIR / "raw" / "history"
HYDE_CACHE_DIR = DATA_DIR / "raw" / "reel_hyde"
CHANGE_CACHE_DIR = DATA_DIR / "raw" / "reel_change"
HYDE_MIN_SIGMA_KM = 9.3 / 2  # 5 arc-minute HYDE cell (~9.3 km), matching build_history.py
_DATA = json.loads((HISTORY_DIR / "answers.json").read_text()) if (HISTORY_DIR / "answers.json").exists() else {"years": {}}
SNAPSHOTS: dict[int, dict[str, dict]] = {int(year): entries for year, entries in _DATA["years"].items()}
YEARS = sorted(SNAPSHOTS)
CATEGORIES = ["Countries", "Continents", *CONTINENT_NAMES]
# GHS-POP R2023A epochs start in 1975 (every 5 years through 2025).
# HYDE 3.2.1 covers decades before 1975; each post-1975 year uses its own
# true GHS-POP epoch raster (never the 2025 raster reused for earlier years).
GHS_FROM = 1975
GHS_PRESENT = 2025
GHS_EPOCHS = (1975, 1980, 1985, 1990, 1995, 2000, 2005, 2010, 2015, 2020)

_ghs_lock = threading.Lock()


def entry(year: int, territory_id: str) -> dict | None:
    return SNAPSHOTS.get(year, {}).get(territory_id)


def categories(e: dict) -> list[str]:
    return ["Countries", e["continent"]] if e["continent"] else ["Continents"]


def region(e: dict) -> str:
    return e["continent"] or "Continent"


def in_category(year: int, territory_id: str, category: str | None) -> bool:
    """Whether a historical territory belongs in a Random/catalog pool."""
    e = entry(year, territory_id)
    if e is None:
        return False
    if not category or category == "all":
        return True
    if category == "100 Largest Countries":
        # Same idea as the present game: the 100 biggest countries by area that year.
        countries = sorted(
            ((i, x) for i, x in SNAPSHOTS[year].items() if x["continent"]),
            key=lambda item: item[1]["area_km2"],
            reverse=True,
        )[:100]
        return territory_id in {i for i, _ in countries}
    return category in categories(e)


def playable_ids(year: int, category: str | None = None) -> list[str]:
    return [i for i in SNAPSHOTS[year] if in_category(year, i, category)]


@cache
def _borders() -> dict[str, dict]:
    data = json.loads((HISTORY_DIR / "borders.geojson").read_text())
    return {f["properties"]["key"]: f["geometry"] for f in data["features"]}


def get_shape_on(year: int, territory_id: str) -> dict:
    """GeoJSON Feature for a territory as it was in `year`."""
    e = SNAPSHOTS[year][territory_id]
    if e["border"] is None:
        return {**get_shape(territory_id), "properties": {"name": e["name"]}}
    return {"type": "Feature", "properties": {"name": e["name"]}, "geometry": _borders()[e["border"]]}


@cache
def load_density(year: int, territory_id: str) -> list[dict]:
    path = HISTORY_DIR / "density" / str(year) / f"{territory_id}.json"
    return json.loads(path.read_text()) if path.exists() else []


def _present_density(territory_id: str) -> list[dict]:
    path = DATA_DIR / "density" / f"{territory_id}.json"
    return json.loads(path.read_text()) if path.exists() else []


def ghs_raster_path(year: int) -> Path | None:
    """Path to the true GHS-POP R2023A 30ss GeoTIFF for `year`, if present."""
    name = f"GHS_POP_E{year}_GLOBE_R2023A_4326_30ss_V1_0.tif"
    for candidate in (GHS_DIR / name, DATA_DIR / "raw" / name):
        if candidate.exists():
            return candidate
    return None


def hyde_raster_path(year: int) -> Path | None:
    """Path to the HYDE 3.2.1 5 arc-minute GeoTIFF for `year`, if present."""
    candidate = HYDE_RAW_DIR / f"hyde_popc_{year}.tif"
    return candidate if candidate.exists() else None


def _raster_on_shape(
    territory_id: str,
    year: int,
    shape: dict,
    raster_path: Path | None,
    cache_dir: Path,
    *,
    min_sigma_km: float | None = None,
    cache_stem: str | None = None,
) -> dict | None:
    if raster_path is None:
        return None
    cache = cache_dir / str(year) / f"{cache_stem or territory_id}.json"
    if cache.exists():
        return json.loads(cache.read_text())
    try:
        import rasterio
        from compute_com import center_of_mass
    except ImportError:
        return None
    kwargs = {"min_sigma_km": min_sigma_km} if min_sigma_km is not None else {}
    try:
        # GDAL/rasterio is not safe to share across FastAPI worker threads.
        with _ghs_lock:
            with rasterio.open(raster_path) as src:
                computed = center_of_mass(src, shape, **kwargs)
    except Exception:
        return None
    if computed is None:
        return None
    answer, density = computed
    pop = answer["population"]
    # A bad GeoTIFF tile can decode as a huge finite number instead of raising.
    if not (0 < pop < 12_000_000_000) or not math.isfinite(answer["sigma_km"]) or answer["sigma_km"] <= 0:
        return None
    if not all(math.isfinite(v) for v in (answer["lat"], answer["lon"])):
        return None
    payload = {
        "trueCom": {"lat": answer["lat"], "lon": answer["lon"]},
        "sigmaKm": answer["sigma_km"],
        "population": answer["population"],
        "areaKm2": answer["area_km2"],
        "density": density,
    }
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(payload) + "\n")
    return payload


def ghs_on_shape(territory_id: str, year: int, shape: dict, cache_stem: str | None = None) -> dict | None:
    """True GHS-POP `year` epoch mass clipped to `shape`. Cached under data/raw/reel_ghs/."""
    return _raster_on_shape(
        territory_id, year, shape, ghs_raster_path(year), GHS_CACHE_DIR, cache_stem=cache_stem
    )


def hyde_on_shape(territory_id: str, year: int, shape: dict, cache_stem: str | None = None) -> dict | None:
    """HYDE 3.2.1 `year` population mass clipped to `shape`. Cached under data/raw/reel_hyde/."""
    return _raster_on_shape(
        territory_id,
        year,
        shape,
        hyde_raster_path(year),
        HYDE_CACHE_DIR,
        min_sigma_km=HYDE_MIN_SIGMA_KM,
        cache_stem=cache_stem,
    )


def blended_timeline(territory_id: str) -> list[dict]:
    """HYDE decades before 1975, true GHS-POP 5-year epochs from 1975 through 2025."""
    from daily_schedule import ANSWERS
    from territories import TERRITORIES_BY_ID

    present_ghs: dict | None = None
    present_name: str | None = None
    if territory_id in ANSWERS:
        answer = ANSWERS[territory_id]
        t = TERRITORIES_BY_ID.get(territory_id)
        present_name = t.name if t else territory_id
        present_ghs = {
            "trueCom": {"lat": answer["lat"], "lon": answer["lon"]},
            "sigmaKm": answer["sigma_km"],
            "population": answer["population"],
            "areaKm2": answer["area_km2"],
            "density": _present_density(territory_id),
        }

    all_hyde = timeline_frames(territory_id)
    territory = TERRITORIES_BY_ID.get(territory_id)
    if not all_hyde and territory is not None and territory.source == "states" and present_ghs is not None:
        shape = get_shape(territory_id)
        name = present_name or territory_id
        frames: list[dict] = []
        for year in YEARS:
            if year >= GHS_FROM:
                continue
            hyde = hyde_on_shape(territory_id, year, shape)
            if hyde is not None:
                frames.append({"year": year, "name": name, "modernName": None, **hyde, "shape": shape, "source": "hyde"})
        for year in GHS_EPOCHS:
            ghs = ghs_on_shape(territory_id, year, shape)
            if ghs is not None:
                frames.append({"year": year, "name": name, "modernName": None, **ghs, "shape": shape, "source": "ghs"})
            elif year in YEARS:
                hyde = hyde_on_shape(territory_id, year, shape)
                if hyde is not None:
                    frames.append(
                        {"year": year, "name": name, "modernName": None, **hyde, "shape": shape, "source": "hyde"}
                    )
        frames.append(
            {
                "year": GHS_PRESENT,
                "name": name,
                "modernName": None,
                **present_ghs,
                "shape": shape,
                "present": True,
                "source": "ghs",
            }
        )
        return frames

    frames = [{**f, "source": "hyde"} for f in all_hyde if f["year"] < GHS_FROM]
    hyde_post = {f["year"]: f for f in all_hyde if f["year"] >= GHS_FROM}

    for year in GHS_EPOCHS:
        if year in hyde_post:
            base = hyde_post[year]
            ghs = ghs_on_shape(territory_id, year, base["shape"])
            if ghs is not None:
                frames.append({**base, **ghs, "source": "ghs"})
            else:
                # Epoch raster not downloaded yet — keep the real HYDE decade,
                # never substitute another year's GHS raster.
                frames.append({**base, "source": "hyde"})
            continue

        # Off-decade GHS epochs (1975, 1985, 1995, 2005, 2015, 2020).
        if year in (2015, 2020):
            if present_ghs is None:
                continue
            shape = get_shape(territory_id)
            name = present_name or territory_id
            modern = None
        else:
            prev_e = entry(year - 5, territory_id)
            next_e = entry(year + 5, territory_id)
            if prev_e is None or next_e is None:
                continue
            # Use the following decade's border when it changed mid-decade
            # (e.g. reunified Germany for 1995), keeping exact CShapes outlines.
            shape = get_shape_on(year + 5, territory_id)
            name = next_e["name"]
            modern = next_e["today"]

        ghs = ghs_on_shape(territory_id, year, shape)
        if ghs is None:
            continue
        frames.append(
            {
                "year": year,
                "name": name,
                "modernName": modern,
                **ghs,
                "shape": shape,
                "source": "ghs",
            }
        )

    if present_ghs is not None:
        frames.append(
            {
                "year": GHS_PRESENT,
                "name": present_name or (frames[-1]["name"] if frames else territory_id),
                "modernName": None,
                **present_ghs,
                "shape": get_shape(territory_id),
                "present": True,
                "source": "ghs",
            }
        )
    return frames


def timeline_frames(territory_id: str) -> list[dict]:
    """One frame per historical year this territory exists (oldest first)."""
    frames: list[dict] = []
    for year in YEARS:
        e = entry(year, territory_id)
        if e is None:
            continue
        frames.append(
            {
                "year": year,
                "name": e["name"],
                "modernName": e["today"],
                "trueCom": {"lat": e["lat"], "lon": e["lon"]},
                "sigmaKm": e["sigma_km"],
                "population": e["population"],
                "areaKm2": e["area_km2"],
                "shape": get_shape_on(year, territory_id),
                "density": load_density(year, territory_id),
            }
        )
    return frames


def reel_catalog(min_years: int = 5) -> list[dict]:
    """Territories with enough historical frames for a CoM migration reel."""
    by_id: dict[str, list[int]] = {}
    names: dict[str, str] = {}
    modern: dict[str, str | None] = {}
    for year in YEARS:
        for tid, e in SNAPSHOTS[year].items():
            by_id.setdefault(tid, []).append(year)
            names[tid] = e["name"]
            modern[tid] = e["today"]
    from daily_schedule import ANSWERS
    from territories import TERRITORIES

    out = []
    for tid, years in by_id.items():
        hyde = [y for y in years if y < GHS_FROM]
        if len(hyde) < min_years and tid not in ANSWERS:
            continue
        if len(years) < min_years:
            continue
        out.append(
            {
                "id": tid,
                "name": names[tid],
                "modernName": modern[tid],
                "years": len(years) + (1 if tid in ANSWERS else 0),
                "fromYear": years[0],
                "toYear": GHS_PRESENT if tid in ANSWERS else years[-1],
            }
        )

    # US states use their present-day borders clipped against HYDE/GHS rasters on demand.
    state_decades = [
        y
        for y in YEARS
        if (y < GHS_FROM and hyde_raster_path(y) is not None)
        or (y >= GHS_FROM and (ghs_raster_path(y) is not None or hyde_raster_path(y) is not None))
    ]
    state_ghs = [y for y in GHS_EPOCHS if ghs_raster_path(y) is not None]
    state_span = sorted(set(state_decades) | set(state_ghs) | {GHS_PRESENT})
    if len(state_span) >= min_years:
        state_year_count = len(state_decades) + 1 if state_decades else len(state_span)
        for t in TERRITORIES:
            if t.source != "states" or t.id not in ANSWERS or t.id in by_id:
                continue
            out.append(
                {
                    "id": t.id,
                    "name": t.name,
                    "modernName": None,
                    "region": "US",
                    "years": state_year_count,
                    "fromYear": state_span[0],
                    "toYear": GHS_PRESENT,
                }
            )

    out.sort(key=lambda item: (-item["years"], item["name"]))
    return out


def reel_snapshot_years() -> list[int]:
    return sorted({y for y in YEARS if y < GHS_FROM} | set(GHS_EPOCHS) | {GHS_PRESENT})


def _cluster_grid_specs(shapes: list[dict]) -> tuple[bool, list[dict]]:
    """Build one canonical aligned grid spec per polygon cluster across all frames."""
    from compute_com import DENSITY_MAX_CELLS, bounds, clusters, shift_east

    geoms = [s["geometry"] for s in shapes if s and s.get("geometry")]
    if not geoms:
        return False, []

    polys: list = []
    for g in geoms:
        if g["type"] == "Polygon":
            polys.append(g["coordinates"])
        elif g["type"] == "MultiPolygon":
            polys.extend(g["coordinates"])
    union_geom: dict = {"type": "MultiPolygon", "coordinates": polys}
    west, _, east, _ = bounds(union_geom)
    shifted = (east - west) > 180
    if shifted:
        union_geom = shift_east(union_geom)

    specs: list[dict] = []
    for w, s, e, n in clusters(union_geom):
        dlon = max(e - w, 1e-4)
        dlat = max(n - s, 1e-4)
        # Never over-subdivide past GHS-POP native 30 arc-second (1/120 deg) cells.
        ghs_cols = max(1, math.ceil(dlon * 120))
        ghs_rows = max(1, math.ceil(dlat * 120))
        scale = min(1.0, DENSITY_MAX_CELLS / max(ghs_cols, ghs_rows))
        specs.append(
            {
                "west": float(w),
                "south": float(s),
                "east": float(e),
                "north": float(n),
                "width": max(1, int(round(ghs_cols * scale))),
                "height": max(1, int(round(ghs_rows * scale))),
            }
        )
    return shifted, specs


def _sample_raster_density(src, spec: dict):
    """Sample a raster onto a fixed (west, south, east, north, width, height) grid as people/km²."""
    import numpy as np
    from compute_com import EARTH_RADIUS_KM, read_window

    w, s, e, n = spec["west"], spec["south"], spec["east"], spec["north"]
    out_cols, out_rows = spec["width"], spec["height"]
    pop, transform = read_window(src, w, s, e, n)
    rows, cols = pop.shape
    if rows == 0 or cols == 0:
        return np.zeros((out_rows, out_cols), dtype=np.float32)

    pop = np.where(np.isfinite(pop) & (pop > 0), pop, 0.0)
    res_lon, res_lat = transform.a, transform.e  # res_lat is negative (north-up)
    lat_top = np.radians(transform.f + np.arange(rows) * res_lat)
    cell_area = EARTH_RADIUS_KM**2 * np.radians(res_lon) * (
        np.sin(lat_top) - np.sin(lat_top + np.radians(res_lat))
    )

    dst_lon = (e - w) / out_cols
    dst_lat = (n - s) / out_rows
    if abs(res_lon) <= dst_lon and abs(res_lat) <= dst_lat and cols >= out_cols and rows >= out_rows:
        src_lons = transform.c + (np.arange(cols) + 0.5) * res_lon
        src_lats = transform.f + (np.arange(rows) + 0.5) * res_lat
        bin_c = np.clip(np.floor((src_lons - w) / (e - w) * out_cols).astype(np.int32), 0, out_cols - 1)
        bin_r = np.clip(np.floor((n - src_lats) / (n - s) * out_rows).astype(np.int32), 0, out_rows - 1)
        flat = (bin_r[:, None] * out_cols + bin_c[None, :]).ravel()
        n_bins = out_rows * out_cols
        sum_pop = np.bincount(flat, weights=pop.ravel(), minlength=n_bins).reshape(out_rows, out_cols)
        area_2d = np.broadcast_to(cell_area[:, None], pop.shape)
        sum_area = np.bincount(flat, weights=area_2d.ravel(), minlength=n_bins).reshape(out_rows, out_cols)
        return np.divide(sum_pop, sum_area, out=np.zeros_like(sum_pop), where=sum_area > 0).astype(np.float32)

    src_density = np.divide(pop, cell_area[:, None], out=np.zeros_like(pop), where=cell_area[:, None] > 0)
    dst_lons = w + (np.arange(out_cols) + 0.5) / out_cols * (e - w)
    dst_lats = n - (np.arange(out_rows) + 0.5) / out_rows * (n - s)
    sc = np.clip(np.floor((dst_lons - transform.c) / res_lon).astype(np.int32), 0, cols - 1)
    sr = np.clip(np.floor((dst_lats - transform.f) / res_lat).astype(np.int32), 0, rows - 1)
    return src_density[sr[:, None], sc[None, :]].astype(np.float32)


def _aligned_density_cached(
    territory_id: str,
    year: int,
    source: str,
    raster_path: Path,
    specs: list[dict],
) -> list | None:
    """Return cached list of float32 density arrays aligned to `specs`."""
    import hashlib
    import numpy as np
    import rasterio

    sig = hashlib.sha1(json.dumps(specs, sort_keys=True).encode()).hexdigest()[:12]
    cache_path = CHANGE_CACHE_DIR / territory_id / f"{source}_{year}_{sig}.npz"
    if cache_path.is_file():
        try:
            with np.load(cache_path) as data:
                arrays = [data[f"g{i}"] for i in range(len(specs))]
            return arrays
        except Exception:
            pass

    try:
        with _ghs_lock:
            with rasterio.open(raster_path) as src:
                arrays = [_sample_raster_density(src, spec) for spec in specs]
    except Exception:
        return None

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(cache_path, **{f"g{i}": arr for i, arr in enumerate(arrays)})
    return arrays


def population_change_timeline(
    territory_id: str,
    from_year: int | None = None,
    to_year: int | None = None,
    mode: str = "cumulative",
    frames: list[dict] | None = None,
) -> dict | None:
    """Diverging population density change timeline (green = growth, red = decline).

    Encodes signed `log1p(|Δ density|)` (people/km²) against a single symmetric
    99th-percentile scale across all frames in the span:
      0       = unpopulated in both years
      1..127  = decrease (1 = strongest)
      128     = no change
      129..255 = increase (255 = strongest)
    """
    import base64
    import numpy as np
    from affine import Affine
    from rasterio.features import geometry_mask
    from compute_com import shift_east

    all_frames = frames if frames is not None else blended_timeline(territory_id)
    if len(all_frames) < 2:
        return None

    lo = all_frames[0]["year"] if from_year is None else from_year
    hi = all_frames[-1]["year"] if to_year is None else to_year
    if lo > hi:
        lo, hi = hi, lo

    selected = [f for f in all_frames if lo <= f["year"] <= hi]
    if len(selected) < 2:
        return None

    shifted, specs = _cluster_grid_specs([f["shape"] for f in all_frames])
    if not specs:
        return None

    # Keep a single dataset (HYDE) whenever the entire span is covered by HYDE
    # and starts before GHS-POP (1975), avoiding resolution-jump artifacts.
    prefer_hyde = lo < GHS_FROM and hi <= 2010
    loaded: list[tuple[dict, str, list]] = []
    used_sources: set[str] = set()
    for frame in selected:
        year = frame["year"]
        source: str | None = None
        rpath: Path | None = None
        if prefer_hyde and hyde_raster_path(year) is not None:
            source, rpath = "hyde", hyde_raster_path(year)
        elif year >= GHS_FROM and ghs_raster_path(year) is not None:
            source, rpath = "ghs", ghs_raster_path(year)
        elif hyde_raster_path(year) is not None:
            source, rpath = "hyde", hyde_raster_path(year)
        if source is None or rpath is None:
            continue
        grids = _aligned_density_cached(territory_id, year, source, rpath, specs)
        if grids is not None:
            loaded.append((frame, source, grids))
            used_sources.add(source)

    if len(loaded) < 2:
        return None

    pairs: list[tuple[dict, dict, list, list, list]] = []
    abs_samples: list = []
    for i in range(1, len(loaded)):
        base_frame, _, base_grids = loaded[0] if mode == "cumulative" else loaded[i - 1]
        cur_frame, _, cur_grids = loaded[i]
        signed_list = []
        active_list = []
        for g0, g1 in zip(base_grids, cur_grids):
            diff = g1.astype(np.float32) - g0.astype(np.float32)
            signed = np.sign(diff) * np.log1p(np.abs(diff))
            active = (g0 > 0) | (g1 > 0)
            signed_list.append(signed)
            active_list.append(active)
            if active.any():
                abs_samples.append(np.abs(signed[active]))
        pairs.append((base_frame, cur_frame, signed_list, active_list, [g1 - g0 for g0, g1 in zip(base_grids, cur_grids)]))

    if abs_samples:
        all_abs = np.concatenate(abs_samples)
        max_abs = max(float(np.percentile(all_abs, 99.0)), 0.5)
    else:
        max_abs = 1.0
    scale_max = float(math.expm1(max_abs))

    # Cache inside-border masks by geometry JSON so static-border territories mask once.
    mask_cache: dict[str, list] = {}
    out_frames: list[dict] = []
    for base_frame, cur_frame, signed_list, active_list, diff_list in pairs:
        geom = cur_frame["shape"]["geometry"]
        geom_key = json.dumps(geom, sort_keys=True)
        if geom_key not in mask_cache:
            g_use = shift_east(geom) if shifted else geom
            masks = []
            for spec in specs:
                dx = (spec["east"] - spec["west"]) / spec["width"]
                dy = (spec["north"] - spec["south"]) / spec["height"]
                t = Affine(dx, 0.0, spec["west"], 0.0, -dy, spec["north"])
                m = ~geometry_mask([g_use], out_shape=(spec["height"], spec["width"]), transform=t, all_touched=True)
                masks.append(m)
            mask_cache[geom_key] = masks
        masks = mask_cache[geom_key]

        encoded_grids = []
        total_active = 0
        grew_cells = 0
        shrank_cells = 0
        for spec, signed, active, diff, inside in zip(specs, signed_list, active_list, diff_list, masks):
            norm = np.clip(signed / max_abs, -1.0, 1.0)
            vals = np.where(active, np.clip(np.round(128.0 + norm * 127.0), 1, 255), 0).astype(np.uint8)
            encoded_grids.append(
                {
                    "west": spec["west"],
                    "north": spec["north"],
                    "east": spec["east"],
                    "south": spec["south"],
                    "width": spec["width"],
                    "height": spec["height"],
                    "values": base64.b64encode(vals.tobytes()).decode(),
                }
            )
            pop_in = active & inside
            total_active += int(pop_in.sum())
            grew_cells += int((pop_in & (diff > 0.5)).sum())
            shrank_cells += int((pop_in & (diff < -0.5)).sum())

        pop0 = int(base_frame["population"])
        pop1 = int(cur_frame["population"])
        delta = pop1 - pop0
        pct = (delta / pop0 * 100.0) if pop0 > 0 else 0.0
        grew_pct = round(grew_cells / total_active * 100.0, 1) if total_active > 0 else 0.0
        shrank_pct = round(shrank_cells / total_active * 100.0, 1) if total_active > 0 else 0.0
        out_frames.append(
            {
                "fromYear": base_frame["year"],
                "toYear": cur_frame["year"],
                "name": cur_frame["name"],
                "fromPopulation": pop0,
                "toPopulation": pop1,
                "delta": delta,
                "deltaPct": round(pct, 2),
                "grewPct": grew_pct,
                "shrankPct": shrank_pct,
                "shape": cur_frame["shape"],
                "change": encoded_grids,
            }
        )

    return {
        "id": territory_id,
        "name": loaded[-1][0]["name"],
        "fromYear": loaded[0][0]["year"],
        "toYear": loaded[-1][0]["year"],
        "mode": mode,
        "scaleMax": round(scale_max, 2),
        "mixedSources": len(used_sources) > 1,
        "frames": out_frames,
    }


def _round_coords(coords, digits: int):
    if isinstance(coords[0], (int, float)):
        return [round(c, digits) for c in coords]
    return [_round_coords(c, digits) for c in coords]


@cache
def get_world_preview(year: int) -> dict:
    """That year's countries at low detail, named as in its catalog."""
    from shapely.geometry import MultiPolygon, mapping, shape
    from shapely.geometry.polygon import orient

    features = []
    for e in SNAPSHOTS[year].values():
        if e["border"] is None:
            continue
        geom = shape(_borders()[e["border"]]).simplify(0.2, preserve_topology=True)
        parts = sorted(getattr(geom, "geoms", [geom]), key=lambda p: p.area, reverse=True)
        # Simplifying can collapse or flip specks; d3 draws a flipped one as the
        # whole globe. Keep the main part even when the place is tiny.
        parts = [orient(p, sign=-1.0) for i, p in enumerate(parts) if p.area > 0 and (i == 0 or p.area >= 0.01)]
        if not parts:
            continue
        simple = mapping(parts[0] if len(parts) == 1 else MultiPolygon(parts))
        features.append(
            {
                "type": "Feature",
                "properties": {"name": e["name"]},
                "geometry": {"type": simple["type"], "coordinates": _round_coords(simple["coordinates"], 2)},
            }
        )
    return {"type": "FeatureCollection", "features": features}
