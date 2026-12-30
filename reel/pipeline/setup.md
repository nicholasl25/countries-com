# YouTube Short upload — one-time setup

Same Google Cloud app as Arena is fine. If Arena already posts Shorts, skip this and set:

```bash
export COM_YT_DIR=/Users/nicholas/Desktop/Arena/youtube
```

## Dedicated credentials

1. Google Cloud Console → enable **YouTube Data API v3**
2. OAuth consent screen → scopes:
   - `https://www.googleapis.com/auth/youtube.upload`
   - `https://www.googleapis.com/auth/youtube.force-ssl`
3. Credentials → **OAuth client ID** → **Desktop app**
4. Copy client id/secret into `reel/pipeline/.env` (from `.env.example`)
5. `reel/pipeline/.venv/bin/python reel/pipeline/scripts/auth.py`

Sign in with the **YouTube channel** Google account. Token saves to `reel/pipeline/token.json` (or `$COM_YT_DIR/token.json`).

Test unlisted:

```bash
reel/pipeline/.venv/bin/python reel/pipeline/scripts/upload_short.py \
  --file reel/recordings/raw/luxembourg-1890-2025.webm \
  --title "Test upload #Shorts" \
  --description "#Shorts" \
  --privacy unlisted
```
