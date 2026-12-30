#!/usr/bin/env python3
"""Check whether a video file meets YouTube Shorts constraints."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path


def probe_with_ffprobe(path: Path) -> dict | None:
    if not shutil.which("ffprobe"):
        return None
    cmd = [
        "ffprobe",
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_streams",
        "-show_format",
        str(path),
    ]
    try:
        out = subprocess.check_output(cmd, stderr=subprocess.DEVNULL, text=True)
        return json.loads(out)
    except (subprocess.CalledProcessError, json.JSONDecodeError):
        return None


def parse_reel_meta(path: Path) -> dict:
    """united-states-1890-2025.webm (or ...-change-1975-2025.webm, ...-landuse-..., ...-2.webm) → territory + year span."""
    stem = path.stem
    parts = stem.split("-")
    # Strip trailing dedup counter added when saving a second copy (e.g. -2).
    if len(parts) >= 3 and parts[-1].isdigit() and len(parts[-1]) <= 2 and parts[-2].isdigit() and len(parts[-2]) == 4:
        parts.pop()
    years: list[int] = []
    while parts and parts[-1].isdigit() and len(parts[-1]) == 4:
        years.append(int(parts.pop()))
    years.reverse()
    reel_format = "com"
    metric = None
    layer_tags = {"change", "landuse", "urban", "elevation", "temp", "precip", "tempchange", "precipchange", "carbonchange"}
    if "regions" in parts:
        idx = parts.index("regions")
        reel_format = "regions"
        metric = parts[idx + 1] if idx + 1 < len(parts) else "income"
        territory = "-".join(parts[:idx]) or "world"
        name = {"world": "World", "us": "United States"}.get(territory, territory.replace("-", " ").title())
        return {
            "territoryId": territory,
            "displayName": name,
            "fromYear": years[0] if years else None,
            "toYear": years[-1] if len(years) > 1 else years[0] if years else None,
            "format": reel_format,
            "metric": metric,
        }
    if parts and parts[-1] in layer_tags:
        reel_format = parts.pop()
    territory = "-".join(parts) if parts else stem
    label = territory
    for prefix in ("us-", "ca-", "uk-"):
        if label.startswith(prefix):
            label = label[len(prefix):]
            break
    name = label.replace("-", " ").title()
    return {
        "territoryId": territory,
        "displayName": name,
        "fromYear": years[0] if years else None,
        "toYear": years[-1] if len(years) > 1 else years[0] if years else None,
        "format": reel_format,
    }


def main() -> None:
    if len(sys.argv) != 2:
        print("Usage: python validate_short.py /path/to/video.webm", file=sys.stderr)
        raise SystemExit(2)

    path = Path(sys.argv[1]).expanduser().resolve()
    if not path.is_file():
        print(json.dumps({"ok": False, "error": f"Not found: {path}"}))
        raise SystemExit(1)

    info = probe_with_ffprobe(path)
    meta = parse_reel_meta(path)
    result: dict = {
        "path": str(path),
        "filename": path.name,
        **meta,
        "ok": True,
        "warnings": [],
        "errors": [],
    }

    if info is None:
        result["warnings"].append(
            "ffprobe not installed — skipping duration/aspect checks. Install ffmpeg for validation."
        )
        print(json.dumps(result, indent=2))
        return

    duration = float(info.get("format", {}).get("duration", 0))
    result["durationSec"] = round(duration, 2)

    video_stream = next(
        (s for s in info.get("streams", []) if s.get("codec_type") == "video"),
        None,
    )
    if video_stream:
        w = int(video_stream.get("width", 0))
        h = int(video_stream.get("height", 0))
        result["width"] = w
        result["height"] = h
        result["aspectRatio"] = f"{w}:{h}"
        if h <= w:
            result["errors"].append(f"Not vertical ({w}x{h}). Shorts need height > width.")
        if w > 0 and h / w < 1.5:
            result["warnings"].append("Aspect ratio may be too wide for Shorts (target 9:16).")

    if duration > 60:
        result["errors"].append(f"Duration {duration:.1f}s exceeds 60s Shorts limit.")
    elif duration > 55:
        result["warnings"].append(f"Duration {duration:.1f}s is close to 60s limit.")

    if result["errors"]:
        result["ok"] = False

    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
