"""Download HYDE land-use / urban-rural grids and the elevation raster.

HYDE 3.2.1 members are range-read out of the same baseline zip as population.
Elevation is ETOPO 2022 60 arc-second surface height.

    python reel/api/fetch_layers.py
"""

from __future__ import annotations

import sys
import urllib.request
import zipfile
from pathlib import Path

import rasterio

_BACKEND = Path(__file__).resolve().parents[2] / "backend"
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

from build_history import HYDE_ZIP_URL, HttpRangeFile, RAW_DIR, read_member

# HYDE 3.3 decades plus the last published year. Falls back to 3.2.1 through 2017
# until the 3.3 NetCDF files are downloaded.
LAYER_YEARS_321 = list(range(1890, 2011, 10)) + [2017]
LAYER_YEARS_33 = list(range(1890, 2021, 10)) + [2023]
HYDE33_DIR = _BACKEND / "data" / "raw" / "hyde33"
HYDE33_BASE = "https://zenodo.org/records/23208896/files"
HYDE33_FILES = {
    "cropland": "cropland.nc",
    "pasture": "pasture.nc",
    "rangeland": "rangeland.nc",
    "urbc": "urban_population.nc",
    "rurc": "rural_population.nc",
}
# Zenodo record 23208896 content lengths. A partial download must not count as ready.
HYDE33_SIZES = {
    "cropland.nc": 448_144_261,
    "pasture.nc": 215_853_600,
    "rangeland.nc": 266_665_174,
    "urban_population.nc": 99_073_913,
    "rural_population.nc": 648_917_515,
}
HYDE_LAYERS = {
    "cropland": "baseline/asc/{year}AD_lu/cropland{year}AD.asc",
    "pasture": "baseline/asc/{year}AD_lu/pasture{year}AD.asc",
    "rangeland": "baseline/asc/{year}AD_lu/rangeland{year}AD.asc",
    "urbc": "baseline/asc/{year}AD_pop/urbc_{year}AD.asc",
    "rurc": "baseline/asc/{year}AD_pop/rurc_{year}AD.asc",
}


def hyde33_ready() -> bool:
    for name in HYDE33_FILES.values():
        path = HYDE33_DIR / name
        if not path.exists() or path.stat().st_size != HYDE33_SIZES[name]:
            return False
    return True


def layer_years() -> list[int]:
    if hyde33_ready() and all(hyde_layer_path(kind, 2023).exists() for kind in HYDE33_FILES):
        return LAYER_YEARS_33
    return LAYER_YEARS_321


LAYER_YEARS = LAYER_YEARS_321
DATA_DIR = _BACKEND / "data"
ETOPO_DIR = DATA_DIR / "raw" / "etopo"
ETOPO_PATH = ETOPO_DIR / "ETOPO_2022_v1_60s_surface.tif"
ETOPO_URL = (
    "https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/"
    "60s_surface_elev_gtif/ETOPO_2022_v1_60s_N90W180_surface.tif"
)
CHELSA_DIR = DATA_DIR / "raw" / "chelsa"
CHELSA_BIO1 = CHELSA_DIR / "CHELSA_bio1_1981-2010_V.2.1.tif"
CHELSA_BIO12 = CHELSA_DIR / "CHELSA_bio12_1981-2010_V.2.1.tif"
CHELSA_BASE = "https://os.zhdk.cloud.switch.ch/chelsav2/GLOBAL/climatologies/1981-2010/bio"


def hyde_layer_path(kind: str, year: int) -> Path:
    return RAW_DIR / f"hyde_{kind}_{year}.tif"


def _asc_to_tif(asc: Path, dest: Path) -> None:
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
        dest.parent.mkdir(parents=True, exist_ok=True)
        with rasterio.open(dest, "w", **profile) as dst:
            dst.write(src.read(1).astype("float32"), 1)


def _hyde33_years(ds) -> list[int]:
    import netCDF4

    time = ds.variables["time"]
    dates = netCDF4.num2date(time[:], time.units, getattr(time, "calendar", "standard"))
    return [int(d.year) for d in dates]


def _write_hyde33_year(kind: str, year: int) -> None:
    import netCDF4
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin

    dest = hyde_layer_path(kind, year)
    path = HYDE33_DIR / HYDE33_FILES[kind]
    with netCDF4.Dataset(path) as ds:
        years = _hyde33_years(ds)
        if year not in years:
            raise RuntimeError(f"HYDE 3.3 {kind} has no year {year}")
        idx = years.index(year)
        var_name = next(name for name in ds.variables if name not in ("lat", "lon", "time", "latitude", "longitude"))
        data = np.array(ds.variables[var_name][idx], dtype=np.float32)
        fill = getattr(ds.variables[var_name], "_FillValue", None)
        if fill is not None:
            data = np.where(data == fill, np.nan, data)
        lat_name = "lat" if "lat" in ds.variables else "latitude"
        lon_name = "lon" if "lon" in ds.variables else "longitude"
        lats = np.array(ds.variables[lat_name][:], dtype=np.float64)
        lons = np.array(ds.variables[lon_name][:], dtype=np.float64)
    if lats[0] < lats[-1]:
        data = data[::-1, :]
        lats = lats[::-1]
    res_lon = float(abs(lons[1] - lons[0]))
    res_lat = float(abs(lats[0] - lats[1]))
    west = float(lons[0] - res_lon / 2)
    north = float(lats[0] + res_lat / 2)
    dest.parent.mkdir(parents=True, exist_ok=True)
    profile = {
        "driver": "GTiff",
        "height": data.shape[0],
        "width": data.shape[1],
        "count": 1,
        "dtype": "float32",
        "crs": "EPSG:4326",
        "transform": from_origin(west, north, res_lon, res_lat),
        "compress": "deflate",
        "nodata": -9999.0,
    }
    data = np.where(np.isfinite(data), data, -9999.0).astype(np.float32)
    with rasterio.open(dest, "w", **profile) as dst:
        dst.write(data, 1)


def ensure_hyde33(years: list[int] | None = None) -> bool:
    """Download HYDE 3.3 NetCDF grids and write the reel years as GeoTIFFs."""
    HYDE33_DIR.mkdir(parents=True, exist_ok=True)
    years = years or LAYER_YEARS_33
    for kind, name in HYDE33_FILES.items():
        dest = HYDE33_DIR / name
        if dest.exists() and dest.stat().st_size == HYDE33_SIZES[name]:
            continue
        url = f"{HYDE33_BASE}/{name}?download=1"
        tmp = dest.with_suffix(".nc.part")
        print(f"Downloading {url}...", flush=True)
        urllib.request.urlretrieve(url, tmp)
        tmp.replace(dest)
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    for year in years:
        for kind in HYDE33_FILES:
            dest = hyde_layer_path(kind, year)
            src = HYDE33_DIR / HYDE33_FILES[kind]
            # Rewrite 3.2.1 tifs (older than the 3.3 NetCDF) so 1890-2017 match 3.3.
            if dest.exists() and dest.stat().st_mtime >= src.stat().st_mtime:
                continue
            print(f"Writing HYDE 3.3 {kind} {year}...", flush=True)
            _write_hyde33_year(kind, year)
    return True


def ensure_hyde_layers(years: list[int] | None = None, kinds: list[str] | None = None) -> None:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    if hyde33_ready():
        try:
            ensure_hyde33(years or LAYER_YEARS_33)
            return
        except Exception as exc:
            print(f"HYDE 3.3 extract failed ({exc}); falling back to HYDE 3.2.1.", flush=True)
    years = years or LAYER_YEARS_321
    kinds = kinds or list(HYDE_LAYERS)
    missing = [(kind, year) for year in years for kind in kinds if not hyde_layer_path(kind, year).exists()]
    if not missing:
        return
    with zipfile.ZipFile(HttpRangeFile(HYDE_ZIP_URL)) as archive:
        for kind, year in missing:
            member = HYDE_LAYERS[kind].format(year=year)
            print(f"Reading {member} from the HYDE 3.2.1 zip...", flush=True)
            asc = RAW_DIR / f"{kind}_{year}AD.asc"
            asc.write_bytes(read_member(archive, member))
            _asc_to_tif(asc, hyde_layer_path(kind, year))
            asc.unlink()


def ensure_etopo() -> Path:
    if ETOPO_PATH.exists() and ETOPO_PATH.stat().st_size > 1_000_000:
        return ETOPO_PATH
    ETOPO_DIR.mkdir(parents=True, exist_ok=True)
    tmp = ETOPO_PATH.with_suffix(".tif.part")
    print(f"Downloading {ETOPO_URL}...", flush=True)
    urllib.request.urlretrieve(ETOPO_URL, tmp)
    tmp.replace(ETOPO_PATH)
    return ETOPO_PATH


def chelsa_path(bio: int) -> Path:
    return CHELSA_BIO1 if bio == 1 else CHELSA_BIO12


def ensure_chelsa() -> None:
    CHELSA_DIR.mkdir(parents=True, exist_ok=True)
    for dest in (CHELSA_BIO1, CHELSA_BIO12):
        if dest.exists() and dest.stat().st_size > 1_000_000:
            continue
        url = f"{CHELSA_BASE}/{dest.name}"
        tmp = dest.with_suffix(".tif.part")
        print(f"Downloading {url}...", flush=True)
        urllib.request.urlretrieve(url, tmp)
        tmp.replace(dest)


def main() -> None:
    ensure_hyde_layers()
    ensure_etopo()
    ensure_chelsa()
    try:
        from climate import ensure_cru

        ensure_cru()
    except Exception as exc:
        print(f"CRU climate download skipped: {exc}", flush=True)


if __name__ == "__main__":
    main()
