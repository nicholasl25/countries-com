#!/usr/bin/env python3
"""Convert webm to vertical-friendly mp4 (h264 + aac) for YouTube upload.

A CC0 bed from reel/pipeline/music/ is mixed in unless COM_REEL_MUSIC=0.
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

PIPELINE = Path(__file__).resolve().parents[1]
MUSIC_DIR = PIPELINE / "music"
MUSIC_EXTS = {".mp3", ".wav", ".m4a", ".aac", ".ogg"}
FADE_IN = 0.25
FADE_OUT = 1.0


def music_tracks() -> list[Path]:
    if not MUSIC_DIR.is_dir():
        return []
    return sorted(
        p for p in MUSIC_DIR.iterdir() if p.is_file() and p.suffix.lower() in MUSIC_EXTS
    )


def pick_track(src: Path, tracks: list[Path]) -> Path:
    digest = hashlib.sha1(src.name.encode()).digest()
    return tracks[digest[0] % len(tracks)]


def probe_duration(path: Path) -> float | None:
    if shutil.which("ffprobe"):
        try:
            out = subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_entries",
                    "format=duration",
                    "-of",
                    "default=nw=1:nk=1",
                    str(path),
                ],
                text=True,
            ).strip()
            if out and out != "N/A":
                value = float(out)
                if value > 0:
                    return value
        except (subprocess.CalledProcessError, ValueError):
            pass
    # MediaRecorder webm often has no container duration.
    proc = subprocess.run(
        ["ffmpeg", "-i", str(path), "-f", "null", "-"],
        capture_output=True,
        text=True,
        check=False,
    )
    times = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", proc.stderr)
    if not times:
        return None
    hours, minutes, seconds = times[-1]
    value = int(hours) * 3600 + int(minutes) * 60 + float(seconds)
    return value if value > 0 else None


def convert(src: Path, dst: Path) -> None:
    tracks = [] if os.environ.get("COM_REEL_MUSIC") == "0" else music_tracks()
    cmd = ["ffmpeg", "-y", "-i", str(src)]
    if tracks:
        track = pick_track(src, tracks)
        duration = probe_duration(src)
        fade_out_start = max(0.0, duration - FADE_OUT) if duration else None
        audio = (
            f"loudnorm=I=-14:TP=-1.5:LRA=11,"
            f"aresample=48000,"
            f"afade=t=in:st=0:d={FADE_IN}"
        )
        if fade_out_start is not None:
            audio += f",afade=t=out:st={fade_out_start:.3f}:d={FADE_OUT}"
        cmd += [
            "-stream_loop",
            "-1",
            "-i",
            str(track),
            "-filter_complex",
            f"[1:a]{audio}[a]",
            "-map",
            "0:v:0",
            "-map",
            "[a]",
            "-shortest",
        ]
        print(f"Music: {track.name}", file=sys.stderr)
    else:
        cmd += ["-c:a", "aac", "-b:a", "128k"]
        if os.environ.get("COM_REEL_MUSIC") != "0":
            print("No music beds in reel/pipeline/music; converting video only.", file=sys.stderr)

    cmd += [
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "23",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-ar",
        "48000",
        "-movflags",
        "+faststart",
        "-pix_fmt",
        "yuv420p",
        str(dst),
    ]
    subprocess.check_call(cmd)


def main() -> None:
    if len(sys.argv) != 2:
        print("Usage: python convert_for_short.py /path/to/video.webm", file=sys.stderr)
        raise SystemExit(2)

    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found. Install: brew install ffmpeg")

    src = Path(sys.argv[1]).expanduser().resolve()
    if not src.is_file():
        raise SystemExit(f"Not found: {src}")

    dst = src.with_suffix(".mp4")
    if dst.exists():
        n = 2
        while True:
            candidate = src.with_name(f"{src.stem}-yt{n}.mp4")
            if not candidate.exists():
                dst = candidate
                break
            n += 1

    convert(src, dst)
    print(dst)


if __name__ == "__main__":
    main()
