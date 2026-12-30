# Countries-CoM

**Countries-CoM** (Countries Center of Mass) is a map game: you see a territory, click where you think the population-weighted center of mass is, and get scored on how close you land.

There are 304 playable territories: 231 countries and territories, the 50 US states, Canada's 13 provinces and territories, the UK's 4 nations, and the 6 continents. Borders come from [us-atlas](https://github.com/topojson/us-atlas) (US states), [world-atlas](https://github.com/topojson/world-atlas) (countries, 1:50m), and [Natural Earth](https://www.naturalearthdata.com/) 1:50m (Canada and the UK, via `build_subdivisions.py`). Answers are precomputed from the [GHS-POP](https://human-settlement.emergency.copernicus.eu/ghs_pop2023.php) 2025 population grid (~1 km, European Commission JRC, CC BY 4.0).

## Run locally

```bash
npm install
npm run setup:api   # one-time: creates backend/.venv and installs Python deps
npm run dev
```

Open [http://127.0.0.1:4317](http://127.0.0.1:4317). `npm run dev` starts both the Vite frontend (port 4317) and the Python API (FastAPI on port 8787); Vite proxies `/api` to the API. Interactive API docs are at [http://127.0.0.1:8787/docs](http://127.0.0.1:8787/docs).

The precomputed answers are committed in `backend/data/answers.json`, so you don't need the population data to play.

### Scripts

| Command             | What it does |
| ------------------- | ------------ |
| `npm run dev`       | Frontend + API with reload |
| `npm run dev:web`   | Frontend only |
| `npm run dev:api`   | API only (uvicorn with reload) |
| `npm run setup:api` | Create `backend/.venv` and install `backend/requirements.txt` |
| `npm run data:com`  | Recompute `backend/data/answers.json` (downloads the ~480 MB GHS-POP raster into `backend/data/raw/` on first run; gitignored) |
| `npm run data:metrics` | Recompute forest / lights / cows answers + heat maps under `backend/data/metrics/` (downloads VIIRS, EDGAR, ESA CCI Biomass into `raw/` on first run) |
| `npm run data:mainland` | Recompute mainland-only answers for countries with overseas / far-flung parts (`backend/data/mainland/`) |
| `npm run data:capitals` | Rebuild `backend/data/capitals.json` from Natural Earth populated places |
| `npm run build`     | Typecheck + production build of the frontend |
| `npm run setup:pipeline` | One-time venv for local YouTube Shorts posting (`reel/pipeline/`) |
| `npm run reel:post -- --file reel/recordings/raw/….webm --yes` | Validate + caption + upload a reel Short |

### Local CoM migration reels (not deployed)

With `npm run dev`, open [/reel](http://127.0.0.1:4317/reel) — a dev-only studio that animates a territory’s population heat map and CoM path across decades, then records a 9:16 WebM. Countries with overseas land can switch the reel to mainland only (`mainland=1`). Posting uses the same pattern as the Arena Shorts pipeline; see [`reel/README.md`](reel/README.md). Production builds keep `/reel` as a local-only notice; `/api/reel*` is disabled when `STATIC_DIR=/app/dist` (Fly) unless `REEL_ENABLED=1`.

## How it fits together

```
src/            frontend (never sees population data or answers up front)
  App.tsx       header menu + page switch (path routes, see router.ts)
  pages/        DailyGame, RandomGame, Catalog, CatalogTerritory, About, Sources
  components/   GuessRound, DailySummary, AuthMenu, TerritoryMap, RegionCard, TimeTravel, …
  reel/         local-only Shorts studio UI (dev); CSS lives here too
  daily.ts      daily helpers: local date, progress, share text
  auth.ts       optional Supabase email/password session + anon score id
  api/          types + HTTP client (contract shared with the server)
  geo.ts / heatmap.ts / regions.ts / metrics.tsx / analytics.ts
backend/        Python — see backend/README.md
  main.py             FastAPI app (game + catalog + SPA); mounts reel/api when present
  daily_schedule.py   validates/loads data/daily.csv
  scores.py           optional Supabase scores + routes
  territories.py / history.py / metrics.py / mainland.py
  compute_*.py / build_*.py   offline data rebuild (not in the Docker image)
  data/               answers, borders, daily.csv, density, history, mainland, …
reel/           local Shorts studio (not in the Docker image)
  api/                /api/reel* routes
  pipeline/           record / caption / YouTube upload
  recordings/         raw, composed, and posted clips
supabase/       SQL migrations for `daily_scores` and `capital_daily_scores` (run in Supabase)
```

API (all lat/lon; errors return `{ "error": "message" }`):

- `GET  /api/territory[?id=|?category=]` → `{ id, name, region, shape }` (random unless `id` is given; `category` limits the pick to a catalog category or `100 Largest Countries` by area, the Random page's default), where `shape` is a GeoJSON Polygon/MultiPolygon feature (no answer included)
- `POST /api/guess` with `{ territoryId, guess: { lat, lon } }` → `{ trueCom: { lat, lon }, sigmaKm, distanceKm, score, density }` (`sigmaKm` is the population spread, see Scoring), where `density` is a list of coarse population-density grids (≤256 cells on the long side, one per group of nearby parts, e.g. mainland France, Réunion, …) the frontend draws as a heat map

- `GET  /api/catalog[?year=]` → `{ year, categories, territories: [{ id, name, region, categories, mapName, modernName }] }` (`mapName` is the containing feature in `/api/world`)
- `GET  /api/catalog/{id}[?year=]` → `{ territory, year, modernName, trueCom, sigmaKm, population, areaKm2, density }` — the catalog intentionally shows the answer
- `GET  /api/world[?year=]` → low-detail world map (GeoJSON, ~50 KB gzipped) for the catalog's region previews
- `GET  /api/years` → `{ years }`, the past years the catalog can time travel to (see Time travel)
- `GET  /api/daily?date=YYYY-MM-DD` → `{ date, number, rounds: [Territory, …] }` for the player's local date (404 if none is scheduled, 403 for dates that haven't started anywhere yet)
- `POST /api/daily/score` with `{ date, total, rounds, anonId? }` (+ optional `Authorization: Bearer` Supabase JWT) → `{ plays, betterThan, percentile }` (keeps the higher total per day; 503 if Supabase is not configured)
- `GET  /api/daily/stats?date=` → `{ plays, buckets }` histogram bins of 100 up to 500
- `GET  /api/me/scores` (Bearer JWT) → `{ personalBest, scores: [{ date, total, rounds }, …] }`

### Daily game

Each day's rounds are listed in `backend/data/daily.csv`, one row per day:

```csv
date,easy,state,medium,hard,misc,misc_year,misc_metric
2026-12-08,japan,us-california,kenya,romania,finland,,forest
2026-12-09,germany,us-florida,peru,ghana,siam,1930,
```

Slots are Easy → State → Medium → Hard → Misc. Ids are the ones used in the catalog URLs (`/catalog/<id>`). Misc can optionally time-travel (`misc_year`) **or** use a present-day metric (`misc_metric`: `forest`, `lights`, or `cows`) — not both. The API checks every id on startup and refuses to start if one is unknown, so a typo shows up immediately. It only reloads on Python changes, so touch `main.py` after editing the CSV. The CoM day's number (`Daily #N`) counts from the first date in the file as Day #1. Capitals Daily starts at Day #0. Days with no row show "No daily game today". Progress for the current day is saved in the browser, so a reload keeps the day's scores and can't replay a round. Finished totals are also posted to the API when score tracking is configured (see below).

**Difficulty (Easy / Medium / Hard)** weighs fame, outline shape, and (for continuous countries) dart-board size (`σ` vs land size). See the full country tier list in [`backend/data/country-difficulty.md`](backend/data/country-difficulty.md). Compact / rounded places play easier; long asymmetric shapes and archipelagos play harder (even famous ones like Japan or the Philippines).

Capitals Daily is `backend/data/daily_capitals.csv`. From 2026-12-24, each date must be scheduled in both files, and the five Capitals territories must all differ from that day's Countries-CoM territories. The API refuses to start if either rule is broken.

Set `VITE_API_URL` (see `.env.example`) to point the frontend at a server other than `/api`.

### Analytics (optional)

Daily visitors and plays are tracked with [GoatCounter](https://www.goatcounter.com) (free for personal / small sites, no cookies). Create a site there, then set `VITE_GOATCOUNTER_SITE` to your subdomain code (e.g. `countries-com`) in `.env` locally, or as a Docker/Fly build arg when deploying. The dashboard shows pageviews (`/daily`, `/random`, …) and events: `guess`, `guess-past`, `daily-start`, `daily-complete`.

### Accounts and daily scores (optional)

Accounts (email/password) and score history use [Supabase](https://supabase.com) (free tier). Every finished daily is posted to the API (anonymous browser id, or the signed-in user). Signed-in players keep past totals and a personal best; the finish screen shows **Top X% today**, and a score bar chart once that day has at least 20 plays. Without Supabase env vars the game still works; score endpoints return 503 and the profile button stays hidden.

**One-time setup**

1. Create a free Supabase project.
2. In **SQL Editor**, run [`supabase/migrations/001_daily_scores.sql`](supabase/migrations/001_daily_scores.sql), then [`supabase/migrations/002_capital_daily_scores.sql`](supabase/migrations/002_capital_daily_scores.sql). Capitals Daily scores and the finish histogram need the second table.
3. **Authentication → Providers → Email**: enable Email with password sign-ins (you can leave Google off). Confirm email optional for local testing.
4. **Authentication → URL configuration**: Site URL `https://countries-com.com`. Redirect URLs: `http://127.0.0.1:4317/**`, `http://localhost:4317/**`, `https://countries-com.com/**`, `https://www.countries-com.com/**`.
5. **Project Settings → API Keys**: copy Project URL, `anon` public key, and `service_role` secret.

Local `.env` (see [`.env.example`](.env.example)):

```bash
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...
```

Restart `npm run dev` after editing `.env` (Vite bakes `VITE_*`; the API loads the rest via python-dotenv).

**Fly.io deploy**

Bake the public keys into the image and set backend secrets:

```bash
fly secrets set \
  SUPABASE_URL=https://YOUR_PROJECT.supabase.co \
  SUPABASE_SERVICE_ROLE_KEY=eyJ...

fly deploy \
  --build-arg VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co \
  --build-arg VITE_SUPABASE_ANON_KEY=eyJ...
```

Sanity check: `GET /api/daily/stats?date=YYYY-MM-DD` should return `{ "plays": 0, "buckets": [...] }` (not 503) once secrets are set.

### How the center of mass is computed

Every ~1 km grid cell inside the territory's outline contributes its population as a point mass at the cell center. The CoM is the population-weighted mean of those points as 3D unit vectors, projected back onto the Earth's surface. That point can fall outside the territory (in the sea for archipelagos like Indonesia, or in a neighbor for Palestine), so guesses are accepted anywhere on the map. Territories crossing the 180° meridian (Alaska, Russia, Fiji, …) are shifted east before reading the raster, and territories smaller than one cell use every cell they touch. Uninhabited territories (e.g. Heard Island) and Antarctica are skipped.

The same pass writes downsampled, log-scaled density grids per territory to `data/density/` for the heat map: one grid per group of parts within 1° of each other, so far-flung pieces like France's overseas departments keep full detail when zoomed in (the map supports scroll/pinch zoom and drag; the heat map is drawn once and scales with it). A full run takes under a minute and peaks around 4.5 GB of memory. After rerunning it, restart the API (or touch `main.py`) since density files are cached in memory.

To add or rename a country, edit `backend/data/countries.csv` (`atlas_name` must match the world-atlas shape; `continent` decides which catalog groups it appears in) and rerun `npm run data:com`. Borders come from the [us-atlas](https://github.com/topojson/us-atlas) / [world-atlas](https://github.com/topojson/world-atlas) npm packages (Natural Earth and US Census data), copied into `backend/data/borders/`.

### Other centers of mass (forest / lights / cows)

Countries-Cap is a peer game on the same site. Its Daily, Random, Catalog, About, Sources, and Account pages live under `/capitals`, so opening Catalog from Capitals stays Countries-Cap. Random ends with Open Catalog, which opens that territory, beside a white button to the other game's version. A catalog territory puts that version button beside Play. After a Daily finishes, the page offers the other game. CoM Random stays on people, forest, lights, and cows. Capital practice lives on Cap.

Present-day CoM Random and catalog can switch the weight from people to:

- **Forest** (green) — ESA CCI Biomass aboveground biomass
- **Lights** (black, yellow highs on the heat map) — VIIRS night lights
- **Cows** (yellow) — EDGAR enteric fermentation CH₄ (livestock proxy)

Icons (not emoji) pick the target. In the catalog you can toggle several CoM dots at once (land stays blue) and change which heat map is shown. Time travel stays population-only. Rebuild with `npm run data:metrics`.

### Time travel

The catalog's **Time Travel?** button shows the world on 1 January of every decade from 1890 to 2010 (`/catalog?y=1970`). Each year lists the countries and colonies that existed that day, under the name they had then, with today's name for plain renames ("Dahomey (1970)", now Benin; search finds either), plus the six continents (today's outlines) with that year's population. US states, Canadian provinces and UK nations are present-day only, and past years are browse-only: the game always uses the present. The site turns red while you're in the past. Time travel does not include forest / lights / cows.

Borders are [CShapes 2.0](https://icr.ethz.ch/data/cshapes/) (Schvitz et al. 2022, ETH Zürich), which maps independent states and dependent territories from 1886 to 2019. Population is [HYDE 3.2.1](https://doi.org/10.17026/dans-25g-gez3) (Klein Goldewijk et al. 2017, CC0), a ~9 km (5 arc-minute) historical estimate. Small places therefore look blocky, and a few atolls (Maldives, French Polynesia) have no data and are skipped. Era names live in `backend/data/history_names.csv`: a CShapes name, the year it stopped being used, the name before then, and today's name if it was only a rename.

`backend/.venv/bin/python backend/build_history.py` rebuilds `backend/data/history/` (answers, borders and heat maps, ~12 MB gzipped). On the first run it downloads CShapes (~26 MB) and reads only the 13 population grids it needs (~10 MB each) out of the 5.3 GB HYDE zip, using HTTP range requests. It takes about a minute and a half.

### Scoring

The offline step also finds each territory's **spread σ**, treating its population as a 2D normal distribution around the CoM: a 2D normal has 39.3% of its mass within 1σ, so σ is the distance from the CoM within which 39.3% of people live. Unlike a root-mean-square distance, a few far-off islands (France's overseas departments) can't inflate it. Rings at 1σ, 2σ and 3σ are drawn around the red dot after a guess.

A guess `d` km from the CoM scores `⌈round(1000 · e^(−ln2 · r)) / 10⌉` out of 100, where `r = (d/σ)²` when `d < σ` and `r = d/σ` otherwise. That keeps 100 on the dot and 50 at the 1σ ring, a flat top near the CoM (~96 at 0.25σ, ~84 at 0.5σ), and a gentler exponential past 1σ (~25 at 2σ). The switch is continuous and scores still fall as `d` grows. Judging distance by how spread out the people are, rather than by land area, keeps spread-out archipelagos (Kiribati, Hawaii) fair while still asking for precision where people are concentrated (the Bahamas around Nassau).

## Stack

Vite · React · TypeScript · plain CSS. SVG map drawn with `d3-geo`. Backend: Python · FastAPI · numpy · rasterio. Optional auth/scores: Supabase (email/password + Postgres).
