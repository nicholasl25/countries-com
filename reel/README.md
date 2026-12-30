# Reel studio (local only)

Dev-only CoM Shorts tooling. Not copied into the Fly/Docker image.

| Path | Role |
| --- | --- |
| `/reel` | Studio UI (`src/reel/`) |
| `api/` | FastAPI routes mounted by `backend/main.py` as `/api/reel*` |
| `pipeline/` | Record, validate, caption, convert, YouTube upload |
| `recordings/` | `raw/`, `composed/`, `posted/` clips |

With `npm run dev`, open [http://127.0.0.1:4317/reel](http://127.0.0.1:4317/reel). Countries with overseas land can switch the reel to mainland only. Region-map reels color each country or U.S. state by income or population. Rebuild those series with `backend/.venv/bin/python backend/build_region_metrics.py`. Posting setup is in [`pipeline/README.md`](pipeline/README.md).
