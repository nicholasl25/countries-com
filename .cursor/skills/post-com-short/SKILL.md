---
name: post-com-short
description: Upload Countries-CoM reel recordings as YouTube Shorts. Use when the user asks to post, upload, or publish a CoM reel, migration reel, or countries-com video as a YouTube Short.
---

# Post a Countries-CoM Short

Upload a vertical CoM migration reel via the in-repo pipeline (mirrors Arena’s YouTube flow).

## Prerequisites

- `npm run setup:pipeline` (venv + Google API libs)
- `ffmpeg` on PATH
- YouTube OAuth: Arena reuse (`COM_YT_DIR` → `~/Desktop/Arena/youtube`) **or** `reel/pipeline/.env` + `reel/pipeline/scripts/auth.py`
- Dev studio for new recordings: `npm run dev` → `/reel`

## Workflow

```
- [ ] Step 1: Locate video
- [ ] Step 2: Validate Shorts format
- [ ] Step 3: Draft title + description from caption-template.md
- [ ] Step 4: User approval (unless they said upload without asking)
- [ ] Step 5: Upload with post_reel.py
- [ ] Step 6: Return Short URL
```

### Step 1: Locate video

Default folder: `reel/recordings/raw/*.webm` (and `.mp4`). Newest file if the user did not pass a path.

The reel studio **Record Short** button POSTs to `/api/reel/save` and writes here. No need to fish Downloads.

To capture without clicking: `npm run dev`, then

```bash
reel/pipeline/.venv/bin/python reel/pipeline/scripts/record_reel.py --id {slug}
```

### Step 2: Validate

```bash
reel/pipeline/.venv/bin/python reel/pipeline/scripts/validate_short.py /absolute/path/to/video.webm
```

Need vertical, ≤60s. Convert if needed:

```bash
reel/pipeline/.venv/bin/python reel/pipeline/scripts/convert_for_short.py /absolute/path/to/video.webm
```

Convert also mixes a CC0 bed from `reel/pipeline/music/`. Set `COM_REEL_MUSIC=0` to skip music.

### Step 3: Draft caption

The studio picks a random title/description from `reel/pipeline/caption-template.md` when the reel is recorded and saves it as `reel/recordings/raw/<file>.caption.json`. Reuse that caption unless the user asks to change it. Fill `{name}`, `{fromYear}`, `{toYear}`, `{nameTag}` from the filename (`united-states-1890-2025.webm`) only if no saved caption exists.

Title ≤100 chars, include `#Shorts`. No em dashes. Description includes the game URL from the chosen variant.

### Step 4: Approval

Show title, description, privacy, and file path. Wait unless the user said to upload without asking.

Default privacy: `public`. Offer `unlisted` for tests.

### Step 5: Upload

```bash
reel/pipeline/.venv/bin/python reel/pipeline/scripts/post_reel.py \
  --file "/absolute/path/to/video.webm" \
  --yes \
  --privacy public
```

No `--file` → newest `reel/recordings/raw/` clip. `--id luxembourg` picks that territory’s newest raw file.

### Step 6: Return result

- Watch: `https://youtube.com/shorts/{videoId}`
- Studio: `https://studio.youtube.com/video/{videoId}/edit`

Upload costs 1600 quota units (~6/day on the default quota).

## Security

Never commit or print `.env`, `token.json`, client secrets, or refresh tokens.
