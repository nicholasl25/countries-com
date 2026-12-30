#!/usr/bin/env python3
"""OAuth flow; saves refresh token to token.json."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

from google_auth_oauthlib.flow import InstalledAppFlow

from _yt_paths import skill_dir

SKILL_DIR = skill_dir()
TOKEN_PATH = SKILL_DIR / "token.json"
ENV_PATH = SKILL_DIR / ".env"
SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.force-ssl",
]


def load_env() -> tuple[str, str]:
    if not ENV_PATH.exists():
        raise SystemExit(
            f"Missing {ENV_PATH}. Copy reel/pipeline/.env.example to reel/pipeline/.env "
            "(or set COM_YT_DIR to your Arena/youtube folder)."
        )
    env: dict[str, str] = {}
    for line in ENV_PATH.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        env[key.strip()] = value.strip().strip('"').strip("'")
    client_id = env.get("YT_CLIENT_ID", "")
    client_secret = env.get("YT_CLIENT_SECRET", "")
    if not client_id or not client_secret or "your-client" in client_id:
        raise SystemExit("Set real YT_CLIENT_ID and YT_CLIENT_SECRET in .env")
    return client_id, client_secret


def client_config(client_id: str, client_secret: str) -> dict:
    return {
        "installed": {
            "client_id": client_id,
            "client_secret": client_secret,
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "redirect_uris": ["http://localhost"],
        }
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Sign in to YouTube and save a refresh token")
    parser.add_argument(
        "--timeout",
        type=int,
        default=0,
        help="Seconds to wait for Google sign-in. 0 waits until the browser flow finishes.",
    )
    args = parser.parse_args()
    client_id, client_secret = load_env()
    flow = InstalledAppFlow.from_client_config(
        client_config(client_id, client_secret),
        scopes=SCOPES,
    )
    # Ask again so a revoked or expired login can be replaced, and so the
    # account picker appears instead of silently reusing the last Google session.
    creds = flow.run_local_server(
        port=0,
        open_browser=True,
        timeout_seconds=args.timeout or None,
        access_type="offline",
        prompt="consent select_account",
    )
    if creds is None:
        raise SystemExit("YouTube sign-in timed out. Click Reauthenticate and try again.")
    # Always write into the local pipeline dir unless COM_YT_DIR overrides skill_dir.
    TOKEN_PATH.write_text(creds.to_json())
    print(f"Saved credentials to {TOKEN_PATH}")
    print("You can now run: reel/pipeline/.venv/bin/python reel/pipeline/scripts/upload_short.py --help")


if __name__ == "__main__":
    main()
