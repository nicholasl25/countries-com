"""Offline: build forest / lights / cows CoM answers + heat maps.

    python compute_metrics.py              # all three
    python compute_metrics.py forest lights

Downloads (into data/raw/, gitignored) on first run:

  forest  ESA CCI Biomass ~10 km aboveground biomass (Mg/ha → Mg per cell)
  lights  VIIRS annual night lights 2023 (average_masked radiance)
  cows    EDGAR 2025 enteric fermentation CH₄ (cow proxy), latest year

Writes data/metrics/<id>/answers.json and data/metrics/<id>/density/*.json.
Time travel stays population-only.
"""

from __future__ import annotations

import json
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import array_bounds

from compute_com import center_of_mass
from territories import TERRITORIES, get_shape

DATA_DIR = Path(__file__).parent / "data"
RAW_DIR = DATA_DIR / "raw"
METRICS_DIR = DATA_DIR / "metrics"

# Prefer ~10 km; fall back to ~50 km if the finer aggregate is unavailable.
BIOMASS_CANDIDATES = [
    (
        "ESACCI-BIOMASS-L4-AGB-MERGED-10000m-fv7.0.tif",
        [
            "https://dap.ceda.ac.uk/neodc/esacci/biomass/data/agb/maps/v7.0/geotiff/aggregated/"
            "ESACCI-BIOMASS-L4-AGB-MERGED-10000m-fv7.0.tif",
            "https://data.cci.ceda.ac.uk/thredds/fileServer/esacci/biomass/data/agb/maps/v7.0/"
            "geotiff/aggregated/ESACCI-BIOMASS-L4-AGB-MERGED-10000m-fv7.0.tif",
        ],
    ),
    (
        "ESACCI-BIOMASS-L4-AGB-MERGED-50000m-fv7.0.tif",
        [
            "https://dap.ceda.ac.uk/neodc/esacci/biomass/data/agb/maps/v7.0/geotiff/aggregated/"
            "ESACCI-BIOMASS-L4-AGB-MERGED-50000m-fv7.0.tif",
            "https://data.cci.ceda.ac.uk/thredds/fileServer/esacci/biomass/data/agb/maps/v7.0/"
            "geotiff/aggregated/ESACCI-BIOMASS-L4-AGB-MERGED-50000m-fv7.0.tif",
        ],
    ),
]
BIOMASS_MASS = "esacci_biomass_mass_mg.tif"

VIIRS_NAME = "viirs_2023_average_masked.tif"
VIIRS_URL = "https://data-geo.baobabtech.app/vnl/v22/2023/average_masked.tif"

EDGAR_ZIP = "ENF_emi_nc.zip"
EDGAR_TIF = "edgar_enf_ch4_latest.tif"
EDGAR_URL = (
    "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/EDGAR/datasets/"
    "EDGAR_2025_GHG/CH4/ENF/ENF_emi_nc.zip"
)

EARTH_RADIUS_KM = 6371.0


def download(urls: list[str] | str, dest: Path) -> None:
    if dest.exists() and dest.stat().st_size > 1000:
        return
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    last_err: Exception | None = None
    for url in [urls] if isinstance(urls, str) else urls:
        try:
            print(f"Downloading {url} → {dest.name}...")
            urllib.request.urlretrieve(url, dest)
            if dest.stat().st_size > 1000:
                return
            dest.unlink(missing_ok=True)
        except Exception as err:  # noqa: BLE001
            last_err = err
            print(f"  failed: {err}")
            dest.unlink(missing_ok=True)
    raise RuntimeError(f"Could not download {dest.name}") from last_err


def cell_ha(transform, rows: int, cols: int) -> np.ndarray:
    """Hectares per cell for a north-up lon/lat grid."""
    res_lon, res_lat = transform.a, transform.e  # res_lat negative
    lat_top = np.radians(transform.f + np.arange(rows) * res_lat)
    km2 = EARTH_RADIUS_KM**2 * np.radians(res_lon) * (np.sin(lat_top) - np.sin(lat_top + np.radians(res_lat)))
    return np.abs(km2)[:, None] * np.ones((1, cols)) * 100.0


def ensure_biomass_mass() -> Path:
    """Mg/ha density → Mg mass GeoTIFF (one band, latest year)."""
    out = RAW_DIR / BIOMASS_MASS
    if out.exists() and out.stat().st_size > 1000:
        return out
    src_path: Path | None = None

    def usable(path: Path) -> bool:
        if not path.exists() or path.stat().st_size < 100_000:
            return False
        # 10 km aggregate is tens of MB; reject obviously truncated copies.
        if "10000m" in path.name and path.stat().st_size < 2_000_000:
            return False
        try:
            with rasterio.open(path) as probe:
                _ = probe.count
            return True
        except Exception:  # noqa: BLE001
            return False

    # Prefer an already-downloaded usable file (so a failed 10 km download
    # doesn't block the working 50 km aggregate on every run).
    for name, _urls in BIOMASS_CANDIDATES:
        candidate = RAW_DIR / name
        if usable(candidate):
            src_path = candidate
            break
    if src_path is None:
        for name, urls in BIOMASS_CANDIDATES:
            candidate = RAW_DIR / name
            try:
                download(urls, candidate)
                if not usable(candidate):
                    print(f"  {name} unusable after download; trying next.")
                    candidate.unlink(missing_ok=True)
                    continue
                src_path = candidate
                break
            except Exception as err:  # noqa: BLE001
                print(f"  could not use {name}: {err}")
                candidate.unlink(missing_ok=True)
    if src_path is None:
        raise RuntimeError("Could not download an ESA CCI Biomass aggregate GeoTIFF.")
    print(f"Converting {src_path.name} density (Mg/ha) to mass (Mg)...")
    with rasterio.open(src_path) as src:
        band = src.count  # latest year in the stacked aggregated product
        density = src.read(band, masked=True).filled(0).astype(np.float64)
        density[density < 0] = 0
        mass = density * cell_ha(src.transform, src.height, src.width)
        profile = src.profile | {"count": 1, "dtype": "float32", "compress": "deflate", "nodata": 0}
        with rasterio.open(out, "w", **profile) as dst:
            dst.write(mass.astype(np.float32), 1)
    return out


def ensure_edgar_tif() -> Path:
    out = RAW_DIR / EDGAR_TIF
    if out.exists() and out.stat().st_size > 1000:
        return out

    zip_path = RAW_DIR / EDGAR_ZIP
    download(EDGAR_URL, zip_path)
    print("Unpacking EDGAR enteric fermentation (cows)...")
    import netCDF4

    with zipfile.ZipFile(zip_path) as zf:
        members = sorted(n for n in zf.namelist() if n.endswith((".nc", ".nc4")))
        if not members:
            raise RuntimeError(f"No .nc in {zip_path.name}")
        member = members[-1]
        print(f"  using {member}")
        raw = zf.read(member)

    with tempfile.NamedTemporaryFile(suffix=".nc") as tmp:
        tmp.write(raw)
        tmp.flush()
        with netCDF4.Dataset(tmp.name) as ds:
            var_name = next(
                name
                for name, var in ds.variables.items()
                if name.lower() not in {"lat", "latitude", "lon", "longitude", "time", "crs"}
                and len(getattr(var, "shape", ())) >= 2
            )
            data = np.array(ds.variables[var_name])
            if data.ndim == 3:
                data = data[-1]
            lat_key = next(k for k in ds.variables if "lat" in k.lower())
            lon_key = next(k for k in ds.variables if "lon" in k.lower())
            lat = np.array(ds.variables[lat_key])
            lon = np.array(ds.variables[lon_key])

    if lon.min() >= 0 and lon.max() > 180:
        shift = int(np.searchsorted(lon, 180))
        lon = np.concatenate([lon[shift:] - 360, lon[:shift]])
        data = np.concatenate([data[:, shift:], data[:, :shift]], axis=1)
    if lat[0] < lat[-1]:
        lat = lat[::-1]
        data = data[::-1, :]

    data = np.nan_to_num(data, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float64)
    data[data < 0] = 0

    res_lon = float(lon[1] - lon[0])
    res_lat = float(abs(lat[0] - lat[1]))
    transform = rasterio.transform.from_origin(lon[0] - res_lon / 2, lat[0] + res_lat / 2, res_lon, res_lat)
    profile = {
        "driver": "GTiff",
        "height": data.shape[0],
        "width": data.shape[1],
        "count": 1,
        "dtype": "float32",
        "crs": "EPSG:4326",
        "transform": transform,
        "compress": "deflate",
        "nodata": 0,
    }
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    with rasterio.open(out, "w", **profile) as dst:
        dst.write(data.astype(np.float32), 1)
    west, south, east, north = array_bounds(data.shape[0], data.shape[1], transform)
    print(f"  wrote {out.name} bounds=({west:.1f},{south:.1f},{east:.1f},{north:.1f})")
    return out


def ensure_lights() -> Path:
    path = RAW_DIR / VIIRS_NAME
    download(VIIRS_URL, path)
    return path


METRICS = {
    "forest": {
        "raster": ensure_biomass_mass,
        "source": "ESA CCI Biomass v7 aboveground biomass (Mg), latest year (~10 km or ~50 km aggregate)",
        "min_sigma_km": 5.0,
    },
    "lights": {
        "raster": ensure_lights,
        "source": (
            "VIIRS Nighttime Lights VNL v2.2 2023 average_masked "
            "(Earth Observation Group / Payne Institute; via data-geo)"
        ),
        "min_sigma_km": 0.25,
    },
    "cows": {
        "raster": ensure_edgar_tif,
        "source": "EDGAR 2025 enteric fermentation CH₄ (ENF), latest year — cow/livestock proxy",
        "min_sigma_km": 5.0,
    },
}


def run_metric(metric: str) -> None:
    cfg = METRICS[metric]
    out_dir = METRICS_DIR / metric
    density_dir = out_dir / "density"
    density_dir.mkdir(parents=True, exist_ok=True)
    for old in density_dir.glob("*.json"):
        old.unlink()

    path = cfg["raster"]()
    answers: dict[str, dict] = {}
    skipped: list[str] = []
    with rasterio.open(path) as src:
        for t in TERRITORIES:
            computed = center_of_mass(src, get_shape(t.id), min_sigma_km=cfg["min_sigma_km"])
            if computed is None:
                skipped.append(t.name)
                continue
            a, density = computed
            mass = a["population"]
            answers[t.id] = {
                "lat": a["lat"],
                "lon": a["lon"],
                "mass": int(round(mass)) if mass >= 1 else round(float(mass), 4),
                "area_km2": a["area_km2"],
                "sigma_km": a["sigma_km"],
            }
            (density_dir / f"{t.id}.json").write_text(json.dumps(density) + "\n")
            print(
                f"{metric:<7} {t.name:<12} {a['lat']:8.3f}, {a['lon']:9.3f}  "
                f"mass {answers[t.id]['mass']:>14}  σ {a['sigma_km']:>7,.1f} km",
                flush=True,
            )

    (out_dir / "answers.json").write_text(
        json.dumps({"source": cfg["source"], "answers": answers}, indent=2) + "\n"
    )
    print(f"Wrote {out_dir}/answers.json: {len(answers)} territories")
    if skipped:
        print(f"Skipped (no {metric}): {', '.join(skipped)}")


def main() -> None:
    wanted = [a for a in sys.argv[1:] if a in METRICS] or list(METRICS)
    unknown = [a for a in sys.argv[1:] if a not in METRICS]
    if unknown:
        raise SystemExit(f"Unknown metrics: {', '.join(unknown)}. Choose from: {', '.join(METRICS)}")
    for metric in wanted:
        print(f"\n=== {metric} ===")
        run_metric(metric)


if __name__ == "__main__":
    main()
