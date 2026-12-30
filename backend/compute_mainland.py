"""Offline: CoM answers for mainland-only outlines of overseas countries.

    python compute_mainland.py

Writes `data/mainland/answers.json`, `data/mainland/density/`, and the same
for forest / lights / cows when those rasters are already on disk.
"""

from __future__ import annotations

import json
from pathlib import Path

import rasterio

from compute_com import RASTER_PATH, center_of_mass, ensure_raster
from compute_metrics import METRICS
from mainland import MAINLAND_DIR, mainland_shape, overseas_ids

RAW_DIR = Path(__file__).parent / "data" / "raw"
EXISTING_RASTERS = {
    "forest": RAW_DIR / "esacci_biomass_mass_mg.tif",
    "lights": RAW_DIR / "viirs_2023_average_masked.tif",
    "cows": RAW_DIR / "edgar_enf_ch4_latest.tif",
}


def main() -> None:
    ids = overseas_ids()
    print(f"Overseas / far-part countries: {', '.join(ids) or '(none)'}")
    MAINLAND_DIR.mkdir(parents=True, exist_ok=True)
    (MAINLAND_DIR / "ids.json").write_text(json.dumps(ids, indent=2) + "\n")

    ensure_raster()
    answers: dict[str, dict] = {}
    density_dir = MAINLAND_DIR / "density"
    density_dir.mkdir(exist_ok=True)
    for old in density_dir.glob("*.json"):
        old.unlink()

    with rasterio.open(RASTER_PATH) as src:
        for territory_id in ids:
            computed = center_of_mass(src, mainland_shape(territory_id))
            if computed is None:
                print(f"  skip {territory_id} (no population)")
                continue
            answer, density = computed
            answers[territory_id] = answer
            (density_dir / f"{territory_id}.json").write_text(json.dumps(density) + "\n")
            print(
                f"{territory_id:<22} {answer['lat']:8.3f}, {answer['lon']:9.3f}  "
                f"pop {answer['population']:>13,}  σ {answer['sigma_km']:>7,.1f} km"
            )

    (MAINLAND_DIR / "answers.json").write_text(
        json.dumps(
            {"source": "GHS-POP E2025 R2023A mainland outlines", "answers": answers},
            indent=2,
        )
        + "\n"
    )
    print(f"Wrote {MAINLAND_DIR / 'answers.json'}: {len(answers)} territories")

    for metric, cfg in METRICS.items():
        raster = EXISTING_RASTERS[metric]
        if not raster.exists():
            print(f"Skip {metric}: {raster.name} missing")
            continue
        metric_answers: dict[str, dict] = {}
        metric_dir = MAINLAND_DIR / "metrics" / metric
        metric_density = metric_dir / "density"
        metric_density.mkdir(parents=True, exist_ok=True)
        for old in metric_density.glob("*.json"):
            old.unlink()
        with rasterio.open(raster) as src:
            for territory_id in ids:
                computed = center_of_mass(
                    src, mainland_shape(territory_id), min_sigma_km=cfg["min_sigma_km"]
                )
                if computed is None:
                    continue
                a, density = computed
                mass = a["population"]
                metric_answers[territory_id] = {
                    "lat": a["lat"],
                    "lon": a["lon"],
                    "mass": int(round(mass)) if mass >= 1 else round(float(mass), 4),
                    "area_km2": a["area_km2"],
                    "sigma_km": a["sigma_km"],
                }
                (metric_density / f"{territory_id}.json").write_text(json.dumps(density) + "\n")
        (metric_dir / "answers.json").write_text(
            json.dumps({"source": cfg["source"] + " (mainland outlines)", "answers": metric_answers}, indent=2)
            + "\n"
        )
        print(f"Wrote mainland {metric}: {len(metric_answers)}")


if __name__ == "__main__":
    main()
