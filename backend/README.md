# Backend

FastAPI app served with the built frontend (see root `Dockerfile` / `fly.toml`).

## Runtime (deployed / `npm run dev:api`)

| File | Role |
| --- | --- |
| `main.py` | HTTP app: territory, guess, catalog, world, daily game, SPA. Mounts `reel/api` locally when that folder exists |
| `daily_schedule.py` | Loads / validates `data/daily.csv` and `data/daily_capitals.csv` |
| `capitals.py` | Capital coordinates + size-scaled scoring |
| `scores.py` | Supabase score store + `/api/daily/score`, `/api/daily/stats`, `/api/me/scores` |
| `territories.py` | Playable borders and catalog groups |
| `history.py` | Time-travel snapshots under `data/history/` |
| `metrics.py` | Forest / lights / cows answers + density |
| `mainland.py` | Mainland-only outlines for local reel studio (game keeps full countries) |
| `requirements-serve.txt` | Slim deps for the Docker image |
| `requirements.txt` | Serve + offline compute deps |

## Offline (rebuild data; not in the Docker image)

Run from `backend/` with the venv, or via root npm scripts:

| Script | Output |
| --- | --- |
| `compute_com.py` | `data/answers.json`, `data/density/` (`npm run data:com`) |
| `compute_metrics.py` | `data/metrics/*` (`npm run data:metrics`) |
| `compute_mainland.py` | `data/mainland/*` (`npm run data:mainland`) |
| `build_history.py` | `data/history/` |
| `build_subdivisions.py` | Canada / UK borders |
| `build_continents.py` | Continent cookie-cutter shapes |
| `build_capitals.py` | `data/capitals.json` (`npm run data:capitals`) |

Hand-edited inputs live under `data/` (`daily.csv`, `countries.csv`, `country-difficulty.md`, …).
