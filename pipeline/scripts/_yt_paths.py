"""Resolve YouTube credential directory (local pipeline or Arena reuse)."""

from __future__ import annotations

import os
from pathlib import Path

PIPELINE_DIR = Path(__file__).resolve().parent.parent
ARENA_YT = Path("/Users/nicholas/Desktop/Arena/youtube")


def skill_dir() -> Path:
    override = os.environ.get("COM_YT_DIR") or os.environ.get("YT_DIR")
    if override:
        return Path(override).expanduser().resolve()
    if (PIPELINE_DIR / "token.json").exists() or (PIPELINE_DIR / ".env").exists():
        return PIPELINE_DIR
    if ARENA_YT.is_dir() and (
        (ARENA_YT / "token.json").exists() or (ARENA_YT / ".env").exists()
    ):
        return ARENA_YT
    return PIPELINE_DIR
