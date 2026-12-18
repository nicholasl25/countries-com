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
4. Copy client id/secret into `pipeline/.env` (from `.env.example`)
5. `pipeline/.venv/bin/python pipeline/scripts/auth.py`

Sign in with the **YouTube channel** Google account. Token saves to `pipeline/token.json` (or `$COM_YT_DIR/token.json`).

Test unlisted:

```bash
pipeline/.venv/bin/python pipeline/scripts/upload_short.py \
  --file recordings/raw/luxembourg-1890-2025.webm \
  --title "Test upload #Shorts" \
  --description "#Shorts" \
  --privacy unlisted
```
