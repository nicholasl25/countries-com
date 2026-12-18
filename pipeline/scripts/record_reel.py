#!/usr/bin/env python3
"""Headless-record a CoM reel into recordings/raw/ (Arena-style capture).

Requires `npm run dev` so http://127.0.0.1:4317/reel is up.

  pipeline/.venv/bin/python pipeline/scripts/record_reel.py --id luxembourg
  pipeline/.venv/bin/python pipeline/scripts/record_reel.py --id france --post --yes --privacy unlisted
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = Path(__file__).resolve().parent
RAW = ROOT / "recordings" / "raw"
DEFAULT_URL = "http://127.0.0.1:4317"


def http_ok(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=3) as res:
            return 200 <= res.status < 500
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def raw_names() -> set[str]:
    if not RAW.is_dir():
        return set()
    return {p.name for p in RAW.iterdir() if p.is_file()}


def main() -> None:
    parser = argparse.ArgumentParser(description="Record a Countries.CoM Short via the reel studio")
    parser.add_argument("--id", required=True, help="Territory slug, e.g. luxembourg")
    parser.add_argument("--from-year", type=int, default=None)
    parser.add_argument("--to-year", type=int, default=None)
    parser.add_argument("--base", default=DEFAULT_URL, help="Vite origin (default 127.0.0.1:4317)")
    parser.add_argument("--headed", action="store_true", help="Show the browser while recording")
    parser.add_argument("--timeout", type=int, default=600, help="Seconds to wait for export")
    parser.add_argument("--post", action="store_true", help="Run post_reel.py after a successful save")
    parser.add_argument("--yes", action="store_true", help="Pass --yes to post_reel.py")
    parser.add_argument("--privacy", default=None, choices=["public", "unlisted", "private"])
    args = parser.parse_args()

    if not http_ok(f"{args.base.rstrip('/')}/reel"):
        raise SystemExit(f"Reel studio is not up at {args.base}. Start it with: npm run dev")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise SystemExit(
            "playwright is required for auto-record.\n"
            "  pipeline/.venv/bin/pip install playwright\n"
            "  pipeline/.venv/bin/playwright install chromium"
        ) from exc

    params = ["auto=1"]
    if args.from_year:
        params.append(f"from={args.from_year}")
    if args.to_year:
        params.append(f"to={args.to_year}")
    url = f"{args.base.rstrip('/')}/reel/{args.id}?{'&'.join(params)}"
    before = raw_names()
    RAW.mkdir(parents=True, exist_ok=True)

    print(f"Recording {url}")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=not args.headed)
        page = browser.new_page(viewport={"width": 450, "height": 900})
        page.goto(url, wait_until="domcontentloaded")
        deadline = time.time() + args.timeout
        saved: str | None = None
        while time.time() < deadline:
            added = raw_names() - before
            if added:
                saved = sorted(added)[-1]
                break
            body = page.inner_text("body")
            if "Could not load" in body or "No historical frames" in body:
                browser.close()
                raise SystemExit(f"Reel failed to load for {args.id}")
            page.wait_for_timeout(1000)
        browser.close()

    if not saved:
        raise SystemExit(
            f"Timed out after {args.timeout}s waiting for recordings/raw/. "
            "Is the reel page recording, and did /api/reel/save succeed?"
        )

    dest = RAW / saved
    print(json.dumps({"filename": saved, "path": str(dest)}, indent=2))

    if args.post:
        cmd = [sys.executable, str(SCRIPTS / "post_reel.py"), "--file", str(dest)]
        if args.yes:
            cmd.append("--yes")
        if args.privacy:
            cmd.extend(["--privacy", args.privacy])
        proc = subprocess.run(cmd, check=False)
        raise SystemExit(proc.returncode)


if __name__ == "__main__":
    main()
