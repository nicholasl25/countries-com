"""Local-only CoM Shorts API. Mounted by backend/main.py."""

from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import sys
import threading
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

# Game modules live in backend/; uvicorn is started from that directory.
_BACKEND = Path(__file__).resolve().parents[2] / "backend"
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

import history

REPO_DIR = Path(__file__).resolve().parents[2]
REEL_DIR = REPO_DIR / "reel"
PIPELINE_DIR = REEL_DIR / "pipeline"
REEL_RAW_DIR = REEL_DIR / "recordings" / "raw"
REEL_COMPOSED_DIR = REEL_DIR / "recordings" / "composed"
REEL_POSTED_DIR = REEL_DIR / "recordings" / "posted"
REEL_FOLDERS = {"raw": REEL_RAW_DIR, "composed": REEL_COMPOSED_DIR, "posted": REEL_POSTED_DIR}
REEL_VIDEO_EXTS = {".webm", ".mp4"}
REEL_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")
REEL_MAX_BYTES = 200 * 1024 * 1024

router = APIRouter(tags=["reel"])


def reel_enabled() -> bool:
    """Reel tooling stays local by default; Fly sets STATIC_DIR=/app/dist."""
    flag = os.environ.get("REEL_ENABLED")
    if flag is not None:
        return flag.strip().lower() in ("1", "true", "yes", "on")
    return os.environ.get("STATIC_DIR") != "/app/dist"


def require_reel() -> None:
    if not reel_enabled():
        raise HTTPException(404, "Reel API is disabled on this server.")


@router.get("/api/reel/regions")
def get_reel_regions(scope: str = "world", metric: str = "income") -> dict:
    """Per-country or per-state choropleth timeline for the local reel studio."""
    require_reel()
    api_dir = str(Path(__file__).resolve().parent)
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    import regions as reel_regions

    try:
        return reel_regions.region_timeline(scope, metric)
    except KeyError:
        raise HTTPException(400, "Unknown region scope or metric.") from None
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc
    except ValueError:
        raise HTTPException(404, "Need at least two years of values for that map.") from None


@router.get("/api/reel")
def list_reels(min_years: int = 5) -> dict:
    """Territories with enough historical frames for a migration reel."""
    require_reel()
    years = max(2, min(min_years, 20))
    api_dir = str(Path(__file__).resolve().parent)
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    import clip as reel_clip

    return {
        "territories": reel_clip.catalog_with_overseas(history.reel_catalog(years)),
        "snapshotYears": history.reel_snapshot_years(),
    }


def _load_pipeline_helpers():
    scripts = str(PIPELINE_DIR / "scripts")
    if scripts not in sys.path:
        sys.path.insert(0, scripts)
    import _yt_paths  # type: ignore[import-not-found]
    import post_reel  # type: ignore[import-not-found]
    import validate_short  # type: ignore[import-not-found]

    return _yt_paths, post_reel, validate_short


def _yt_cred_status() -> dict:
    try:
        yt_paths, _, _ = _load_pipeline_helpers()
        cred_dir = yt_paths.skill_dir()
    except Exception:
        return {"source": "missing", "hasToken": False, "hasEnv": False}
    has_token = (cred_dir / "token.json").is_file()
    has_env = (cred_dir / ".env").is_file()
    if cred_dir.resolve() == PIPELINE_DIR.resolve():
        source = "local" if (has_token or has_env) else "missing"
    elif "arena" in str(cred_dir).lower():
        source = "arena"
    else:
        source = "custom"
    return {"source": source, "hasToken": has_token, "hasEnv": has_env}


def _pipeline_python() -> Path:
    py = PIPELINE_DIR / ".venv" / "bin" / "python"
    if not py.is_file():
        raise HTTPException(500, "Pipeline venv missing. Run: npm run setup:pipeline")
    return py


_AUTH_TIMEOUT_SEC = 300
_auth_lock = threading.Lock()
_auth_proc: subprocess.Popen[str] | None = None
_auth_error: str | None = None


def _safe_auth_error(text: str) -> str:
    lines = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if "accounts.google.com" in stripped or stripped.startswith("Please visit this URL"):
            continue
        lines.append(stripped)
    msg = " ".join(lines).strip()
    return (msg or "YouTube sign-in did not finish.")[:400]


def _finish_auth_locked() -> None:
    """Collect a finished auth process. Caller holds `_auth_lock`."""
    global _auth_proc, _auth_error
    proc = _auth_proc
    if proc is None or proc.poll() is None:
        return
    stdout, stderr = proc.communicate()
    code = proc.returncode
    _auth_proc = None
    if code == 0 and _yt_cred_status().get("hasToken"):
        _auth_error = None
        return
    _auth_error = _safe_auth_error(stderr or stdout or "")


def _auth_payload() -> dict:
    with _auth_lock:
        _finish_auth_locked()
        if _auth_proc is not None:
            state = "waiting"
            error = None
        elif _auth_error:
            state = "error"
            error = _auth_error
        else:
            state = "idle"
            error = None
    return {"state": state, "error": error, "auth": _yt_cred_status()}


def _stop_auth_locked() -> None:
    global _auth_proc, _auth_error
    proc = _auth_proc
    if proc is None:
        return
    if proc.poll() is None:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                proc.kill()
            proc.wait(timeout=3)
    _auth_proc = None
    _auth_error = None


def _reel_video_name(filename: str) -> str:
    name = Path(filename).name
    if not REEL_NAME_RE.match(name) or Path(name).suffix.lower() not in REEL_VIDEO_EXTS:
        raise HTTPException(400, "Invalid recording filename.")
    return name


def _reel_file(folder: str, filename: str, *, must_exist: bool = True) -> Path:
    if folder not in REEL_FOLDERS:
        raise HTTPException(400, "Unknown recordings folder.")
    name = _reel_video_name(filename)
    path = REEL_FOLDERS[folder] / name
    if must_exist and not path.is_file():
        raise HTTPException(404, f'Recording "{name}" not found in reel/recordings/{folder}/.')
    return path


def _list_stage_files(folder: str, *, with_draft: bool = False) -> list[dict]:
    directory = REEL_FOLDERS[folder]
    directory.mkdir(parents=True, exist_ok=True)
    files = [p for p in directory.iterdir() if p.is_file() and p.suffix.lower() in REEL_VIDEO_EXTS]
    files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    out = []
    for p in files:
        item = {
            "filename": p.name,
            "bytes": p.stat().st_size,
            "mtime": p.stat().st_mtime,
            "folder": folder,
        }
        if with_draft:
            item["draft"] = _draft_for_file(p)
        out.append(item)
    return out


def _draft_for_file(path: Path) -> dict:
    try:
        _, post_reel, validate_short = _load_pipeline_helpers()
        meta = validate_short.parse_reel_meta(path)
        title, description, settings = post_reel.caption_for_video(path, meta, reroll_hashtags=True)
        saved = post_reel.load_saved_caption(path) or {}
        return {
            "territoryId": meta.get("territoryId"),
            "displayName": meta.get("displayName"),
            "fromYear": meta.get("fromYear"),
            "toYear": meta.get("toYear"),
            "format": meta.get("format", "com"),
            "title": title,
            "description": description,
            "privacy": saved.get("privacy") or settings.get("default_privacy", "public"),
        }
    except Exception:
        return {"title": path.stem, "description": "#Shorts", "privacy": "public"}


@router.get("/api/reel/recordings")
def list_reel_recordings() -> dict:
    """Raw Shorts stashed for the local posting pipeline, with default captions."""
    require_reel()
    return {
        "auth": _yt_cred_status(),
        "recordings": _list_stage_files("raw", with_draft=True),
        "composed": _list_stage_files("composed"),
        "posted": _list_stage_files("posted"),
    }


@router.get("/api/reel/auth")
def reel_auth_status() -> dict:
    """YouTube sign-in status for the local reel studio."""
    require_reel()
    return _auth_payload()


@router.post("/api/reel/auth")
def start_reel_auth() -> dict:
    """Open Google sign-in and replace the saved YouTube token."""
    require_reel()
    global _auth_proc, _auth_error
    current = _auth_payload()
    if current["state"] == "waiting":
        return current
    creds = current["auth"]
    if not creds.get("hasEnv"):
        raise HTTPException(
            400,
            "No YouTube client credentials found. Add reel/pipeline/.env, then reauthenticate.",
        )
    py = _pipeline_python()
    with _auth_lock:
        _finish_auth_locked()
        if _auth_proc is not None:
            return {"state": "waiting", "error": None, "auth": _yt_cred_status()}
        _auth_error = None
        _auth_proc = subprocess.Popen(
            [
                str(py),
                str(PIPELINE_DIR / "scripts" / "auth.py"),
                "--timeout",
                str(_AUTH_TIMEOUT_SEC),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            start_new_session=True,
        )
    return {"state": "waiting", "error": None, "auth": _yt_cred_status()}


@router.post("/api/reel/auth/cancel")
def cancel_reel_auth() -> dict:
    """Stop a YouTube sign-in that is still waiting on the browser."""
    require_reel()
    with _auth_lock:
        _stop_auth_locked()
    return {"state": "idle", "error": None, "auth": _yt_cred_status()}


class ReelPostBody(BaseModel):
    filename: str
    title: str = Field(..., min_length=1, max_length=100)
    description: str = ""
    privacy: str = Field("public", pattern="^(public|unlisted|private)$")


@router.post("/api/reel/post")
def post_reel_endpoint(body: ReelPostBody) -> dict:
    """Validate, convert, and upload a raw Short via reel/pipeline/scripts/post_reel.py."""
    require_reel()
    name = _reel_video_name(body.filename)
    src = _reel_file("raw", name)
    py = _pipeline_python()
    cmd = [
        str(py),
        str(PIPELINE_DIR / "scripts" / "post_reel.py"),
        "--file",
        str(src),
        "--title",
        body.title.strip()[:100],
        "--description",
        body.description,
        "--privacy",
        body.privacy,
        "--yes",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False, timeout=600)
    if proc.returncode != 0:
        msg = (proc.stderr or proc.stdout or "Upload failed.").strip()
        raise HTTPException(500, msg)
    # upload_short.py prints a JSON object near the end of stdout.
    out = proc.stdout
    match = re.search(r"\{\s*\"videoId\"[\s\S]*?\}", out)
    if match:
        try:
            return json.loads(match.group(0))
        except json.JSONDecodeError:
            pass
    return {"ok": True, "output": out.strip()}


@router.post("/api/reel/save")
async def save_reel(file: UploadFile = File(...)) -> dict:
    """Write a recorded 9:16 reel into recordings/raw/ (local pipeline)."""
    require_reel()
    name = Path(file.filename or "reel.webm").name
    if not REEL_NAME_RE.match(name) or Path(name).suffix.lower() not in {".webm", ".mp4"}:
        raise HTTPException(400, "Filename must be alphanumeric (plus . _ -) and .webm/.mp4.")
    data = await file.read()
    if not data:
        raise HTTPException(400, "Empty recording.")
    if len(data) > REEL_MAX_BYTES:
        raise HTTPException(413, "Recording is too large.")
    REEL_RAW_DIR.mkdir(parents=True, exist_ok=True)
    dest = REEL_RAW_DIR / name
    n = 2
    while dest.exists():
        dest = REEL_RAW_DIR / f"{dest.stem}-{n}{dest.suffix}"
        n += 1
    dest.write_bytes(data)
    try:
        _, post_reel, validate_short = _load_pipeline_helpers()
        meta = validate_short.parse_reel_meta(dest)
        title, description, settings = post_reel.draft_caption(meta)
        post_reel.save_caption(
            dest,
            meta,
            title,
            description,
            str(settings.get("default_privacy", "public")),
        )
    except Exception:
        # Caption can still be drafted later when the studio lists recordings.
        pass
    return {"filename": dest.name, "path": str(dest), "bytes": len(data)}


@router.get("/api/reel/recordings/{folder}/{filename}")
def get_reel_recording(folder: str, filename: str, download: int = 0) -> FileResponse:
    """Stream a local recording so the studio can watch or download it."""
    require_reel()
    path = _reel_file(folder, filename)
    media = "video/mp4" if path.suffix.lower() == ".mp4" else "video/webm"
    return FileResponse(
        path,
        media_type=media,
        filename=path.name if download else None,
        content_disposition_type="attachment" if download else "inline",
    )


@router.delete("/api/reel/recordings/{folder}/{filename}")
def delete_reel_recording(folder: str, filename: str) -> dict:
    """Delete a local raw/composed/posted recording."""
    require_reel()
    path = _reel_file(folder, filename)
    path.unlink()
    try:
        _, post_reel, _ = _load_pipeline_helpers()
        sidecar = post_reel.caption_path(path)
        sidecar.unlink(missing_ok=True)
    except Exception:
        pass
    return {"ok": True, "filename": path.name, "folder": folder}


@router.post("/api/reel/recordings/{filename}/caption")
def redraft_reel_caption(filename: str) -> dict:
    """Pick a new title/description variant for a raw Short."""
    require_reel()
    path = _reel_file("raw", filename)
    try:
        _, post_reel, validate_short = _load_pipeline_helpers()
        meta = validate_short.parse_reel_meta(path)
        title, description, settings = post_reel.redraft_caption(path, meta)
        saved = post_reel.load_saved_caption(path) or {}
        return {
            "filename": path.name,
            "draft": {
                "territoryId": meta.get("territoryId"),
                "displayName": meta.get("displayName"),
                "fromYear": meta.get("fromYear"),
                "toYear": meta.get("toYear"),
                "format": meta.get("format", "com"),
                "title": title,
                "description": description,
                "privacy": saved.get("privacy") or settings.get("default_privacy", "public"),
            },
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(500, f"Could not draft a new caption: {exc}") from exc


@router.post("/api/reel/recordings/{filename}/validate")
def validate_reel_recording(filename: str, folder: str = "raw") -> dict:
    """Run pipeline/scripts/validate_short.py on a local recording."""
    require_reel()
    path = _reel_file(folder, filename)
    py = _pipeline_python()
    proc = subprocess.run(
        [str(py), str(PIPELINE_DIR / "scripts" / "validate_short.py"), str(path)],
        capture_output=True,
        text=True,
        check=False,
        timeout=60,
    )
    try:
        report = json.loads(proc.stdout)
    except json.JSONDecodeError:
        raise HTTPException(500, (proc.stderr or proc.stdout or "Validate failed.").strip())
    return report


@router.post("/api/reel/recordings/{filename}/convert")
def convert_reel_recording(filename: str) -> dict:
    """Convert a raw webm to mp4 in recordings/composed/ via convert_for_short.py."""
    require_reel()
    src = _reel_file("raw", filename)
    if src.suffix.lower() == ".mp4":
        REEL_COMPOSED_DIR.mkdir(parents=True, exist_ok=True)
        dest = REEL_COMPOSED_DIR / src.name
        if dest.resolve() != src.resolve():
            dest.write_bytes(src.read_bytes())
        return {"ok": True, "filename": dest.name, "folder": "composed", "skipped": True}
    py = _pipeline_python()
    proc = subprocess.run(
        [str(py), str(PIPELINE_DIR / "scripts" / "convert_for_short.py"), str(src)],
        capture_output=True,
        text=True,
        check=False,
        timeout=180,
    )
    if proc.returncode != 0:
        raise HTTPException(500, (proc.stderr or proc.stdout or "Convert failed.").strip())
    produced = Path(proc.stdout.strip().splitlines()[-1]) if proc.stdout.strip() else src.with_suffix(".mp4")
    if not produced.is_file():
        raise HTTPException(500, "Convert finished but no mp4 was written.")
    REEL_COMPOSED_DIR.mkdir(parents=True, exist_ok=True)
    dest = REEL_COMPOSED_DIR / f"{src.stem}.mp4"
    n = 2
    while dest.exists() and dest.resolve() != produced.resolve():
        dest = REEL_COMPOSED_DIR / f"{src.stem}-{n}.mp4"
        n += 1
    if produced.resolve() != dest.resolve():
        produced.replace(dest)
    return {"ok": True, "filename": dest.name, "folder": "composed", "path": str(dest)}


@router.get("/api/reel/{territory_id}/landuse")
def get_reel_landuse(
    territory_id: str,
    from_year: int | None = None,
    to_year: int | None = None,
    mainland: bool = False,
) -> dict:
    """HYDE cropland / pasture / rangeland timeline for one territory."""
    require_reel()
    api_dir = str(Path(__file__).resolve().parent)
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    import layers as reel_layers

    data = reel_layers.landuse_timeline(
        territory_id, from_year=from_year, to_year=to_year, mainland=mainland
    )
    if data is None:
        raise HTTPException(
            404,
            f'Need HYDE land-use grids and at least two frames for "{territory_id}".',
        )
    return data


@router.get("/api/reel/{territory_id}/urban")
def get_reel_urban(
    territory_id: str,
    from_year: int | None = None,
    to_year: int | None = None,
    mainland: bool = False,
) -> dict:
    """HYDE urban vs rural population timeline for one territory."""
    require_reel()
    api_dir = str(Path(__file__).resolve().parent)
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    import layers as reel_layers

    data = reel_layers.urban_timeline(
        territory_id, from_year=from_year, to_year=to_year, mainland=mainland
    )
    if data is None:
        raise HTTPException(
            404,
            f'Need HYDE urban/rural grids and at least two frames for "{territory_id}".',
        )
    return data


@router.get("/api/reel/{territory_id}/overlay")
def get_reel_overlay(territory_id: str, kind: str = "elevation", mainland: bool = False) -> dict:
    """Static elevation or climate overlay clipped to one territory."""
    require_reel()
    if kind not in ("elevation", "temp", "precip"):
        raise HTTPException(400, 'kind must be "elevation", "temp", or "precip".')
    import layers as reel_layers

    data = reel_layers.overlay_grids(territory_id, kind, mainland=mainland)
    if data is None:
        raise HTTPException(404, f'No {kind} overlay for "{territory_id}".')
    return data


@router.get("/api/reel/{territory_id}/climate")
def get_reel_climate(
    territory_id: str,
    kind: str = "temp",
    from_year: int | None = None,
    to_year: int | None = None,
    mode: str = "cumulative",
    mainland: bool = False,
) -> dict:
    """Temperature or precipitation change timeline (local reel studio)."""
    require_reel()
    if kind not in ("temp", "precip"):
        raise HTTPException(400, 'kind must be "temp" or "precip".')
    if mode not in ("cumulative", "step"):
        raise HTTPException(400, 'mode must be "cumulative" or "step".')
    api_dir = str(Path(__file__).resolve().parent)
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    import climate as reel_climate

    data = reel_climate.climate_change_timeline(
        territory_id, kind, from_year=from_year, to_year=to_year, mode=mode, mainland=mainland
    )
    if data is None:
        raise HTTPException(
            404,
            f'Need CRU climate grids and at least two frames for "{territory_id}".',
        )
    return data


@router.get("/api/reel/{territory_id}/carbon")
def get_reel_carbon(
    territory_id: str,
    from_year: int | None = None,
    to_year: int | None = None,
    mode: str = "cumulative",
    mainland: bool = False,
) -> dict:
    """Fossil CO2 change timeline (local reel studio)."""
    require_reel()
    if mode not in ("cumulative", "step"):
        raise HTTPException(400, 'mode must be "cumulative" or "step".')
    api_dir = str(Path(__file__).resolve().parent)
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    import carbon as reel_carbon

    data = reel_carbon.carbon_change_timeline(
        territory_id, from_year=from_year, to_year=to_year, mode=mode, mainland=mainland
    )
    if data is None:
        raise HTTPException(
            404,
            f'Need ODIAC carbon grids and at least two frames for "{territory_id}".',
        )
    return data


@router.get("/api/reel/{territory_id}/change")
def get_reel_change(
    territory_id: str,
    from_year: int | None = None,
    to_year: int | None = None,
    mode: str = "cumulative",
    mainland: bool = False,
) -> dict:
    """Green/red population density change timeline for one territory (local reel studio)."""
    require_reel()
    if mode not in ("cumulative", "step"):
        raise HTTPException(400, 'mode must be "cumulative" or "step".')
    api_dir = str(Path(__file__).resolve().parent)
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    import clip as reel_clip

    frames = reel_clip.reel_timeline(territory_id, reel_clip.wants_mainland(territory_id, mainland))
    data = history.population_change_timeline(
        territory_id, from_year=from_year, to_year=to_year, mode=mode, frames=frames
    )
    if data is None:
        raise HTTPException(
            404,
            f'Need at least two raster-backed historical frames for "{territory_id}" in that range.',
        )
    return data


@router.get("/api/reel/{territory_id}/present")
def get_reel_present(territory_id: str, metric: str = "population", mainland: bool = False) -> dict:
    """Present-day CoMs and heat map for reel overlays (optionally mainland-only)."""
    require_reel()
    api_dir = str(Path(__file__).resolve().parent)
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    import clip as reel_clip

    if metric == "capital":
        raise HTTPException(400, "Capital is not a heat-map metric.")
    try:
        data = reel_clip.present_payload(territory_id, metric, mainland)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err
    if data is None:
        raise HTTPException(404, f'No {metric} data for "{territory_id}".')
    return data


@router.get("/api/reel/{territory_id}")
def get_reel(territory_id: str, mainland: bool = False) -> dict:
    """HYDE before 1975, GHS after. Local reel studio."""
    require_reel()
    api_dir = str(Path(__file__).resolve().parent)
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    import clip as reel_clip

    use = reel_clip.wants_mainland(territory_id, mainland)
    frames = reel_clip.reel_timeline(territory_id, use)
    if not frames:
        raise HTTPException(404, f'No historical frames for "{territory_id}".')

    return {
        "id": territory_id,
        "name": frames[-1]["name"],
        "fromYear": frames[0]["year"],
        "toYear": frames[-1]["year"],
        "mainland": use,
        "hasOverseas": reel_clip.wants_mainland(territory_id, True),
        "frames": frames,
    }


