# CoM reel → YouTube Shorts pipeline

Local-only, same shape as Arena: record a 9:16 clip, convert, caption, upload.

The `/reel` studio is **dev-only**. `/api/reel*` is off on Fly unless `REEL_ENABLED=1`.

## One-time setup

```bash
npm run setup:pipeline
pipeline/.venv/bin/playwright install chromium   # only needed for auto-record
```

Reuse Arena YouTube OAuth (recommended):

```bash
export COM_YT_DIR=/Users/nicholas/Desktop/Arena/youtube
```

Or dedicated credentials — copy `pipeline/.env.example` → `pipeline/.env` and run:

```bash
pipeline/.venv/bin/python pipeline/scripts/auth.py
```

Needs `ffmpeg` on PATH (`brew install ffmpeg`). See [setup.md](setup.md) for Google Cloud OAuth.

## Daily loop

1. `npm run dev`
2. Open [http://127.0.0.1:4317/reel](http://127.0.0.1:4317/reel), pick a territory, **Record Short**
   - The file is written to `recordings/raw/` (no Downloads shuffle)
3. Post the newest raw clip:

```bash
npm run reel:post -- --yes
```

Omit `--yes` to review the drafted title/description first.

### Fully automated (Playwright)

With the studio already running:

```bash
pipeline/.venv/bin/python pipeline/scripts/record_reel.py \
  --id luxembourg --post --yes --privacy unlisted
```

Year window (optional): `--from-year 1970 --to-year 2025` → `/reel/luxembourg?auto=1&from=1970&to=2025`.

## Scripts

| Script | Role |
|--------|------|
| `scripts/record_reel.py` | Open `/reel/{id}?auto=1`, wait until `recordings/raw/` has the file |
| `scripts/post_reel.py` | Validate → convert → caption → upload → move to `posted/` |
| `scripts/upload_short.py` | YouTube Data API upload |
| `scripts/validate_short.py` | Duration / vertical checks |
| `scripts/convert_for_short.py` | webm → mp4 |
| `scripts/auth.py` | One-time OAuth → `token.json` |

`post_reel.py` with no `--file` posts the newest file in `recordings/raw/`.

Edit voice in `caption-template.md`.
