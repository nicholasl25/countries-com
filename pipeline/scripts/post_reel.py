#!/usr/bin/env python3
"""Validate → (optional convert) → draft caption → upload a CoM migration Short.

Examples:
  pipeline/.venv/bin/python pipeline/scripts/post_reel.py
  pipeline/.venv/bin/python pipeline/scripts/post_reel.py --file recordings/raw/france-1890-2025.webm --yes
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PIPELINE = Path(__file__).resolve().parents[1]
SCRIPTS = Path(__file__).resolve().parent
RECORDINGS = ROOT / "recordings"
RAW = RECORDINGS / "raw"
POSTED = RECORDINGS / "posted"
COMPOSED = RECORDINGS / "composed"
TEMPLATE = PIPELINE / "caption-template.md"


def list_raw() -> list[Path]:
    if not RAW.is_dir():
        return []
    files = [p for p in RAW.iterdir() if p.is_file() and p.suffix.lower() in {".webm", ".mp4"}]
    return sorted(files, key=lambda p: p.stat().st_mtime, reverse=True)


def newest_raw(territory_id: str | None = None) -> Path | None:
    files = list_raw()
    if territory_id:
        prefix = f"{territory_id.lower()}-"
        files = [p for p in files if p.name.lower().startswith(prefix)]
    return files[0] if files else None

sys.path.insert(0, str(SCRIPTS))
from validate_short import parse_reel_meta  # noqa: E402


def load_templates() -> tuple[list[str], str, dict]:
    text = TEMPLATE.read_text() if TEMPLATE.exists() else ""
    title_block = re.search(r"## Title templates.*?```(.*?)```", text, flags=re.S)
    titles = [
        line.strip()
        for line in (title_block.group(1) if title_block else "").splitlines()
        if line.strip() and "{" in line
    ]
    if not titles:
        titles = [
            "Watch {name}'s population center drift {fromYear}–{toYear} #Shorts",
            "{name}: where the people moved ({fromYear}→{toYear}) #Shorts",
        ]
    desc_match = re.search(r"## Description template.*?```(.*?)```", text, flags=re.S)
    description = (
        desc_match.group(1).strip()
        if desc_match
        else "#Shorts #geography #dataviz #population #maps #{nameTag}"
    )
    settings: dict = {
        "default_privacy": "public",
        "category_id": "27",
        "made_for_kids": False,
        "tags": "geography,dataviz,population,maps,shorts",
    }
    yaml_block = re.search(r"```yaml\n(.*?)```", text, flags=re.S)
    if yaml_block:
        for line in yaml_block.group(1).splitlines():
            if ":" not in line or line.strip().startswith("#"):
                continue
            key, _, value = line.partition(":")
            key = key.strip()
            value = value.split("#", 1)[0].strip().strip('"').strip("'")
            if key == "default_privacy":
                settings["default_privacy"] = value
            elif key == "category_id":
                settings["category_id"] = value.strip('"')
            elif key == "made_for_kids":
                settings["made_for_kids"] = value.lower() in ("true", "1", "yes")
            elif key == "tags":
                settings["tags"] = value
    return titles, description, settings


def fill(template: str, meta: dict) -> str:
    name = meta.get("displayName") or "This place"
    name_tag = re.sub(r"[^A-Za-z0-9]", "", name)
    mapping = {
        "name": name,
        "nameTag": name_tag,
        "territoryId": meta.get("territoryId") or "",
        "fromYear": str(meta.get("fromYear") or ""),
        "toYear": str(meta.get("toYear") or ""),
    }
    out = template
    for key, value in mapping.items():
        out = out.replace("{" + key + "}", value)
    return out


def run(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, check=False, text=True, capture_output=True)


def ensure_vertical_mp4(path: Path) -> Path:
    """YouTube accepts webm; convert when ffprobe says it's safer as mp4."""
    if path.suffix.lower() == ".mp4":
        return path
    if not shutil.which("ffmpeg"):
        return path
    COMPOSED.mkdir(parents=True, exist_ok=True)
    dst = COMPOSED / f"{path.stem}.mp4"
    conv = SCRIPTS / "convert_for_short.py"
    # convert_for_short writes next to source; move into composed/
    tmp = path.with_suffix(".mp4")
    proc = run([sys.executable, str(conv), str(path)])
    if proc.returncode != 0:
        print(proc.stderr or proc.stdout, file=sys.stderr)
        return path
    produced = Path(proc.stdout.strip().splitlines()[-1]) if proc.stdout.strip() else tmp
    if produced.is_file():
        shutil.move(str(produced), dst)
        return dst
    return path


def validate(path: Path) -> dict:
    proc = run([sys.executable, str(SCRIPTS / "validate_short.py"), str(path)])
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError:
        return {"ok": False, "errors": [proc.stderr or "validate failed"], "raw": proc.stdout}


def main() -> None:
    parser = argparse.ArgumentParser(description="Post a Countries.CoM migration Short")
    parser.add_argument("--file", default=None, help="Path to .webm / .mp4 (default: newest in recordings/raw)")
    parser.add_argument("--id", default=None, help="Pick newest raw file for this territory slug")
    parser.add_argument("--list", action="store_true", help="List recordings/raw and exit")
    parser.add_argument("--title", default=None, help="Override title")
    parser.add_argument("--description", default=None, help="Override description")
    parser.add_argument("--privacy", default=None, choices=["public", "unlisted", "private"])
    parser.add_argument("--yes", action="store_true", help="Upload without interactive confirm")
    parser.add_argument("--keep", action="store_true", help="Do not move file into recordings/posted/")
    parser.add_argument("--no-convert", action="store_true", help="Skip webm→mp4 conversion")
    args = parser.parse_args()

    if args.list:
        files = list_raw()
        if not files:
            print("No files in recordings/raw/")
            return
        for path in files:
            print(path.name)
        return

    src = Path(args.file).expanduser().resolve() if args.file else newest_raw(args.id)
    if src is None or not src.is_file():
        raise SystemExit(
            "No recording found. Record a Short on /reel (it saves into recordings/raw/), "
            "or pass --file path/to/video.webm"
        )

    meta = parse_reel_meta(src)
    titles, desc_tmpl, settings = load_templates()
    title = args.title or fill(titles[0], meta)
    description = args.description or fill(desc_tmpl, meta)
    privacy = args.privacy or settings["default_privacy"]

    print("=== Draft ===")
    print(f"file:        {src}")
    print(f"territory:   {meta.get('displayName')} ({meta.get('territoryId')})")
    print(f"years:       {meta.get('fromYear')} → {meta.get('toYear')}")
    print(f"title:       {title}")
    print(f"description: {description}")
    print(f"privacy:     {privacy}")
    print(f"category:    {settings['category_id']}")

    report = validate(src)
    if not report.get("ok", False):
        print("Validation failed:", json.dumps(report, indent=2), file=sys.stderr)
        raise SystemExit(1)
    for w in report.get("warnings") or []:
        print(f"warning: {w}")

    upload_path = src if args.no_convert else ensure_vertical_mp4(src)
    if upload_path != src:
        print(f"converted:   {upload_path}")
        report2 = validate(upload_path)
        if not report2.get("ok", False):
            print("Post-convert validation failed:", json.dumps(report2, indent=2), file=sys.stderr)
            raise SystemExit(1)

    if not args.yes:
        answer = input("Upload this Short? [y/N] ").strip().lower()
        if answer not in ("y", "yes"):
            print("Aborted.")
            raise SystemExit(0)

    cmd = [
        sys.executable,
        str(SCRIPTS / "upload_short.py"),
        "--file",
        str(upload_path),
        "--title",
        title,
        "--description",
        description,
        "--privacy",
        privacy,
        "--tags",
        settings["tags"],
        "--category",
        str(settings["category_id"]),
    ]
    if settings.get("made_for_kids"):
        cmd.append("--made-for-kids")

    proc = subprocess.run(cmd, check=False, text=True)
    if proc.returncode != 0:
        raise SystemExit(proc.returncode)

    if not args.keep:
        POSTED.mkdir(parents=True, exist_ok=True)
        dest = POSTED / src.name
        n = 2
        while dest.exists():
            dest = POSTED / f"{src.stem}-{n}{src.suffix}"
            n += 1
        shutil.move(str(src), dest)
        print(f"moved raw → {dest}")


if __name__ == "__main__":
    main()
