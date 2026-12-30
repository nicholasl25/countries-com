#!/usr/bin/env python3
"""Validate → (optional convert) → draft caption → upload a CoM migration Short.

Examples:
  reel/pipeline/.venv/bin/python reel/pipeline/scripts/post_reel.py
  reel/pipeline/.venv/bin/python reel/pipeline/scripts/post_reel.py --file reel/recordings/raw/france-1890-2025.webm --yes
"""

from __future__ import annotations

import argparse
import json
import random
import re
import shutil
import subprocess
import sys
from pathlib import Path

REEL_DIR = Path(__file__).resolve().parents[2]
ROOT = REEL_DIR.parent
PIPELINE = Path(__file__).resolve().parents[1]
SCRIPTS = Path(__file__).resolve().parent
RECORDINGS = REEL_DIR / "recordings"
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


def _channel_settings(text: str) -> dict:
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
    return settings


def _parse_variant_block(block: str) -> dict | None:
    lines = block.strip().splitlines()
    if not lines or not lines[0].lower().startswith("title:"):
        return None
    title = lines[0].split(":", 1)[1].strip()
    description = "\n".join(lines[1:]).strip()
    if not title or not description:
        return None
    return {"title": title, "description": description}


def _variants_under(text: str, heading: str) -> list[dict]:
    match = re.search(rf"{re.escape(heading)}\n(.*?)(?=\n## |\Z)", text, flags=re.S)
    if not match:
        return []
    blocks = re.findall(r"```(.*?)```", match.group(1), flags=re.S)
    variants = []
    for block in blocks:
        parsed = _parse_variant_block(block)
        if parsed:
            variants.append(parsed)
    return variants


def load_templates() -> tuple[dict[str, list[dict]], dict]:
    """Return (format -> caption variants, channel settings)."""
    text = TEMPLATE.read_text() if TEMPLATE.exists() else ""
    com = _variants_under(text, "## CoM caption variants")
    change = _variants_under(text, "## Change caption variants")
    landuse = _variants_under(text, "## Land use caption variants")
    urban = _variants_under(text, "## Urban caption variants")
    elevation = _variants_under(text, "## Elevation caption variants")
    temp = _variants_under(text, "## Temperature caption variants")
    precip = _variants_under(text, "## Precipitation caption variants")
    tempchange = _variants_under(text, "## Temperature change caption variants")
    precipchange = _variants_under(text, "## Precipitation change caption variants")
    carbonchange = _variants_under(text, "## Carbon caption variants")
    regions = _variants_under(text, "## Region map caption variants")
    if not com:
        com = [
            {
                "title": "{name}'s population drift {fromYear}-{toYear} #Shorts",
                "description": (
                    "How {name}'s population center of mass shifted from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #dataviz #population #maps #history #{nameTag}"
                ),
            }
        ]
    if not change:
        change = [
            {
                "title": "{name}'s population change {fromYear}-{toYear} #Shorts",
                "description": (
                    "Where {name}'s population grew (green) and shrank (red) from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #dataviz #population #maps #history #{nameTag}"
                ),
            }
        ]
    fallback = {
        "landuse": [
            {
                "title": "{name} land use {fromYear}-{toYear} #Shorts",
                "description": (
                    "Cropland, pasture, and rangeland across {name} from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #landuse #maps #history #{nameTag}"
                ),
            }
        ],
        "urban": [
            {
                "title": "{name} urban and rural {fromYear}-{toYear} #Shorts",
                "description": (
                    "Where people in {name} lived in towns and countryside from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #urban #maps #history #{nameTag}"
                ),
            }
        ],
        "elevation": [
            {
                "title": "{name} elevation and population {fromYear}-{toYear} #Shorts",
                "description": (
                    "Population over {name}'s elevation from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #elevation #maps #{nameTag}"
                ),
            }
        ],
        "temp": [
            {
                "title": "{name} climate and population {fromYear}-{toYear} #Shorts",
                "description": (
                    "Population over {name}'s annual temperature from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #climate #maps #{nameTag}"
                ),
            }
        ],
        "precip": [
            {
                "title": "{name} rainfall and population {fromYear}-{toYear} #Shorts",
                "description": (
                    "Population over {name}'s annual precipitation from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #climate #maps #{nameTag}"
                ),
            }
        ],
        "tempchange": [
            {
                "title": "{name} temperature change {fromYear}-{toYear} #Shorts",
                "description": (
                    "Where {name} warmed (red) and cooled (blue) from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #climate #maps #{nameTag}"
                ),
            }
        ],
        "precipchange": [
            {
                "title": "{name} rainfall change {fromYear}-{toYear} #Shorts",
                "description": (
                    "Where {name} got wetter (blue) and drier (tan) from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #climate #maps #{nameTag}"
                ),
            }
        ],
        "carbonchange": [
            {
                "title": "{name} carbon emissions {fromYear}-{toYear} #Shorts",
                "description": (
                    "Where fossil CO2 in {name} rose and fell from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #climate #maps #{nameTag}"
                ),
            }
        ],
    }
    variants = {
        "com": com,
        "change": change,
        "landuse": landuse or fallback["landuse"],
        "urban": urban or fallback["urban"],
        "elevation": elevation or fallback["elevation"],
        "temp": temp or fallback["temp"],
        "precip": precip or fallback["precip"],
        "tempchange": tempchange or fallback["tempchange"],
        "precipchange": precipchange or fallback["precipchange"],
        "carbonchange": carbonchange or fallback["carbonchange"],
        "regions": regions or [
            {
                "title": "{name} {metric} {fromYear}-{toYear} #Shorts",
                "description": (
                    "{name} {metric}, mapped place by place, from {fromYear} to {toYear}.\n\n"
                    "Play the map game: https://countries-com.com\n\n"
                    "#Shorts #geography #maps #dataviz #{nameTag}"
                ),
            }
        ],
    }
    return variants, _channel_settings(text)


def fill(template: str, meta: dict) -> str:
    name = meta.get("displayName") or "This place"
    name_tag = re.sub(r"[^A-Za-z0-9]", "", name)
    mapping = {
        "name": name,
        "nameTag": name_tag,
        "territoryId": meta.get("territoryId") or "",
        "fromYear": str(meta.get("fromYear") or ""),
        "toYear": str(meta.get("toYear") or ""),
        "metric": str(meta.get("metric") or ""),
    }
    out = template
    for key, value in mapping.items():
        out = out.replace("{" + key + "}", value)
    return out


def caption_path(video: Path) -> Path:
    return video.with_name(video.name + ".caption.json")


HASHTAG_POOLS: dict[str, list[str]] = {
    "com": [
        "geography", "dataviz", "population", "maps", "history", "cartography",
        "demographics", "geodata", "worldmap", "migration", "centerofmass",
    ],
    "change": [
        "geography", "dataviz", "population", "maps", "history", "cartography",
        "demographics", "geodata", "growth",
    ],
    "landuse": [
        "geography", "landuse", "maps", "history", "dataviz", "agriculture",
        "farmland", "cartography",
    ],
    "urban": [
        "geography", "urban", "maps", "history", "population", "cities", "dataviz",
    ],
    "elevation": [
        "geography", "elevation", "maps", "dataviz", "topography", "terrain", "history",
    ],
    "temp": [
        "geography", "climate", "maps", "dataviz", "temperature", "weather", "history",
    ],
    "precip": [
        "geography", "climate", "maps", "dataviz", "rainfall", "weather", "history",
    ],
    "tempchange": [
        "geography", "climate", "maps", "dataviz", "temperature", "warming", "history",
    ],
    "precipchange": [
        "geography", "climate", "maps", "dataviz", "rainfall", "weather", "history",
    ],
    "carbonchange": [
        "geography", "climate", "maps", "dataviz", "carbon", "emissions", "co2",
    ],
    "regions": [
        "geography", "maps", "dataviz", "income", "population", "economy", "worldmap",
    ],
}

_HASHTAG_LINE = re.compile(r"^(?:#\w+\s*)+$")


def strip_trailing_hashtags(description: str) -> str:
    """Drop a trailing hashtag line so a fresh set can be appended."""
    lines = description.rstrip().splitlines()
    while lines and (not lines[-1].strip() or _HASHTAG_LINE.match(lines[-1].strip())):
        lines.pop()
    return "\n".join(lines).rstrip()


def random_hashtag_line(meta: dict, *, rng: random.Random | None = None) -> str:
    """Roll #Shorts, a shuffled format pool sample, and the territory tag."""
    picker = rng or random
    fmt = str(meta.get("format") or "com")
    pool = list(HASHTAG_POOLS.get(fmt) or HASHTAG_POOLS["com"])
    name = meta.get("displayName") or "This place"
    name_tag = re.sub(r"[^A-Za-z0-9]", "", name)
    pool = [tag for tag in pool if tag.lower() != name_tag.lower()]
    count = picker.randint(4, min(7, len(pool))) if pool else 0
    chosen = picker.sample(pool, count) if count else []
    picker.shuffle(chosen)
    tags = ["#Shorts", *[f"#{tag}" for tag in chosen]]
    if name_tag:
        tags.append(f"#{name_tag}")
    return " ".join(tags)


def attach_hashtags(description: str, meta: dict, *, rng: random.Random | None = None) -> str:
    body = strip_trailing_hashtags(description)
    line = random_hashtag_line(meta, rng=rng)
    return f"{body}\n\n{line}" if body else line


def draft_caption(
    meta: dict,
    *,
    rng: random.Random | None = None,
    avoid_title: str | None = None,
) -> tuple[str, str, dict]:
    """Pick a random title/description variant and a fresh hashtag set."""
    picker = rng or random
    by_format, settings = load_templates()
    variants = by_format.get(str(meta.get("format") or "com")) or by_format["com"]
    filled = []
    for variant in variants:
        title = fill(variant["title"], meta).replace("—", "-").replace("–", "-")[:100]
        description = fill(variant["description"], meta).replace("—", "-").replace("–", "-")
        filled.append((title, description))
    choices = [item for item in filled if item[0] != avoid_title] or filled
    title, description = picker.choice(choices)
    return title, attach_hashtags(description, meta, rng=picker), settings


def save_caption(video: Path, meta: dict, title: str, description: str, privacy: str) -> None:
    payload = {
        "territoryId": meta.get("territoryId"),
        "displayName": meta.get("displayName"),
        "fromYear": meta.get("fromYear"),
        "toYear": meta.get("toYear"),
        "format": meta.get("format", "com"),
        "title": title,
        "description": description,
        "privacy": privacy,
    }
    caption_path(video).write_text(json.dumps(payload, indent=2) + "\n")


def load_saved_caption(video: Path) -> dict | None:
    path = caption_path(video)
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict) or not data.get("title"):
        return None
    return data


def caption_for_video(
    video: Path,
    meta: dict | None = None,
    *,
    persist: bool = True,
    reroll_hashtags: bool = False,
) -> tuple[str, str, dict]:
    """Reuse the caption chosen at record time, or pick and save a new one."""
    meta = meta or parse_reel_meta(video)
    _, settings = load_templates()
    saved = load_saved_caption(video)
    if saved:
        description = str(saved.get("description") or "")
        if reroll_hashtags:
            description = attach_hashtags(description, meta)
        return str(saved["title"]), description, settings
    title, description, settings = draft_caption(meta)
    if persist:
        save_caption(video, meta, title, description, str(settings.get("default_privacy", "public")))
    if reroll_hashtags and persist:
        # Sidecar keeps the record-time set; the studio still shows a fresh roll.
        description = attach_hashtags(description, meta)
    return title, description, settings


def redraft_caption(video: Path, meta: dict | None = None) -> tuple[str, str, dict]:
    """Pick a new title/body variant, save it, and return it with fresh hashtags."""
    meta = meta or parse_reel_meta(video)
    saved = load_saved_caption(video) or {}
    title, description, settings = draft_caption(meta, avoid_title=saved.get("title"))
    privacy = str(saved.get("privacy") or settings.get("default_privacy", "public"))
    save_caption(video, meta, title, description, privacy)
    return title, description, settings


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
    parser = argparse.ArgumentParser(description="Post a Countries-CoM migration Short")
    parser.add_argument("--file", default=None, help="Path to .webm / .mp4 (default: newest in reel/recordings/raw)")
    parser.add_argument("--id", default=None, help="Pick newest raw file for this territory slug")
    parser.add_argument("--list", action="store_true", help="List reel/recordings/raw and exit")
    parser.add_argument("--title", default=None, help="Override title")
    parser.add_argument("--description", default=None, help="Override description")
    parser.add_argument("--privacy", default=None, choices=["public", "unlisted", "private"])
    parser.add_argument("--yes", action="store_true", help="Upload without interactive confirm")
    parser.add_argument("--keep", action="store_true", help="Do not move file into reel/recordings/posted/")
    parser.add_argument("--no-convert", action="store_true", help="Skip webm→mp4 conversion")
    args = parser.parse_args()

    if args.list:
        files = list_raw()
        if not files:
            print("No files in reel/recordings/raw/")
            return
        for path in files:
            print(path.name)
        return

    src = Path(args.file).expanduser().resolve() if args.file else newest_raw(args.id)
    if src is None or not src.is_file():
        raise SystemExit(
            "No recording found. Record a Short on /reel (it saves into reel/recordings/raw/), "
            "or pass --file path/to/video.webm"
        )

    meta = parse_reel_meta(src)
    default_title, default_desc, settings = caption_for_video(src, meta)
    title = args.title or default_title
    description = args.description or default_desc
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
        sidecar = caption_path(src)
        if sidecar.is_file():
            shutil.move(str(sidecar), caption_path(dest))
        print(f"moved raw → {dest}")


if __name__ == "__main__":
    main()
