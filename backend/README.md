# Backend

FastAPI app served with the built frontend (see root `Dockerfile` / `fly.toml`).

## Runtime (deployed / `npm run dev:api`)

| File | Role |
| --- | --- |
| `main.py` | HTTP app: territory, guess, catalog, world, daily game, SPA |
| `daily_schedule.py` | Loads / validates `data/daily.csv` |
| `scores.py` | Supabase score store + `/api/daily/score`, `/api/daily/stats`, `/api/me/scores` |
| `territories.py` | Playable borders and catalog groups |
| `history.py` | Time-travel snapshots under `data/history/` |
| `metrics.py` | Forest / lights / cows answers + density |
| `requirements-serve.txt` | Slim deps for the Docker image |
| `requirements.txt` | Serve + offline compute deps |

## Offline (rebuild data; not in the Docker image)

Run from `backend/` with the venv, or via root npm scripts:

| Script | Output |
| --- | --- |
| `compute_com.py` | `data/answers.json`, `data/density/` (`npm run data:com`) |
| `compute_metrics.py` | `data/metrics/*` (`npm run data:metrics`) |
| `build_history.py` | `data/history/` |
| `build_subdivisions.py` | Canada / UK borders |
| `build_continents.py` | Continent cookie-cutter shapes |

Hand-edited inputs live under `data/` (`daily.csv`, `countries.csv`, `country-difficulty.md`, …).
