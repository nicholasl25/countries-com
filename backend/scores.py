"""Daily score storage via Supabase (PostgREST + Auth) + HTTP routes.

Env (all required for score endpoints; missing → 503):
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY

Access tokens are validated through Supabase Auth (`/auth/v1/user`) so both
legacy HS256 and newer ES256 signing keys work. Mount `router` from `main`.
"""

from __future__ import annotations

import datetime as dt
import os
from typing import Any

import httpx
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

import daily_schedule

GAMES = {
    "com": {"table": "daily_scores", "rpc": "upsert_daily_score"},
    "capitals": {"table": "capital_daily_scores", "rpc": "upsert_capital_daily_score"},
}


def parse_game(game: str | None) -> str:
    value = (game or "com").strip().lower() or "com"
    if value not in GAMES:
        raise HTTPException(400, 'game must be "com" or "capitals".')
    return value


def _store(game: str) -> dict[str, str]:
    return GAMES[parse_game(game)]

# Fixed bins for a 5-round day (0–500): 0–49, 50–99, …, 450–500.
SCORE_BUCKETS = 10
BUCKET_WIDTH = 50


def _url() -> str:
    return (os.environ.get("SUPABASE_URL") or "").rstrip("/")


def _service_key() -> str:
    return os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or ""


def configured() -> bool:
    return bool(_url() and _service_key())


def require_configured() -> None:
    if not configured():
        raise HTTPException(503, "Score tracking is not configured.")


def _headers() -> dict[str, str]:
    key = _service_key()
    return {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }


def _bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(401, "Expected Authorization: Bearer <token>.")
    token = parts[1].strip()
    if not token:
        raise HTTPException(401, "Missing access token.")
    return token


async def user_id_from_bearer(authorization: str | None) -> str | None:
    """Return auth.users id from a Supabase access token, or None if absent."""
    token = _bearer_token(authorization)
    if not token:
        return None
    require_configured()
    # Prefer Auth API over local JWT verify: new projects sign user tokens with ES256.
    async with httpx.AsyncClient(timeout=10.0) as client:
        res = await client.get(
            f"{_url()}/auth/v1/user",
            headers={"apikey": _service_key(), "Authorization": f"Bearer {token}"},
        )
    if res.status_code in (401, 403):
        raise HTTPException(401, "Invalid or expired session.")
    if res.status_code >= 400:
        raise HTTPException(502, f"Auth lookup failed ({res.status_code}).")
    data = res.json()
    uid = data.get("id") if isinstance(data, dict) else None
    if not isinstance(uid, str) or not uid:
        raise HTTPException(401, "Invalid session subject.")
    return uid


async def require_user_id(authorization: str | None) -> str:
    uid = await user_id_from_bearer(authorization)
    if not uid:
        raise HTTPException(401, "Sign in required.")
    return uid

async def _rpc(name: str, body: dict[str, Any]) -> Any:
    require_configured()
    url = f"{_url()}/rest/v1/rpc/{name}"
    async with httpx.AsyncClient(timeout=15.0) as client:
        res = await client.post(url, headers=_headers(), json=body)
    if res.status_code >= 400:
        raise HTTPException(502, f"Score store error ({res.status_code}).")
    if not res.content:
        return None
    return res.json()


async def _select_totals(day: dt.date, game: str = "com") -> list[int]:
    require_configured()
    url = f"{_url()}/rest/v1/{_store(game)['table']}"
    params = {"date": f"eq.{day.isoformat()}", "select": "total"}
    async with httpx.AsyncClient(timeout=15.0) as client:
        res = await client.get(url, headers=_headers(), params=params)
    if res.status_code >= 400:
        raise HTTPException(502, f"Score store error ({res.status_code}).")
    rows = res.json()
    if not isinstance(rows, list):
        raise HTTPException(502, "Unexpected score store response.")
    return [int(r["total"]) for r in rows if "total" in r]


async def _select_user_scores(user_id: str, game: str = "com") -> list[dict[str, Any]]:
    require_configured()
    url = f"{_url()}/rest/v1/{_store(game)['table']}"
    params = {
        "user_id": f"eq.{user_id}",
        "select": "date,total,rounds",
        "order": "date.desc",
    }
    async with httpx.AsyncClient(timeout=15.0) as client:
        res = await client.get(url, headers=_headers(), params=params)
    if res.status_code >= 400:
        raise HTTPException(502, f"Score store error ({res.status_code}).")
    rows = res.json()
    if not isinstance(rows, list):
        raise HTTPException(502, "Unexpected score store response.")
    return rows


def ranking(totals: list[int], my_total: int) -> dict[str, int | None]:
    """betterThan / percentile = % of today's scores strictly below mine (0–100)."""
    plays = len(totals)
    if plays == 0:
        return {"plays": 0, "betterThan": None, "percentile": None}
    worse = sum(1 for t in totals if t < my_total)
    pct = round(100 * worse / plays)
    return {"plays": plays, "betterThan": pct, "percentile": pct}


def bucket_counts(totals: list[int]) -> list[int]:
    buckets = [0] * SCORE_BUCKETS
    for total in totals:
        i = min(max(total, 0) // BUCKET_WIDTH, SCORE_BUCKETS - 1)
        buckets[i] += 1
    return buckets


async def upsert_score(
    *,
    day: dt.date,
    total: int,
    rounds: int,
    user_id: str | None,
    anon_id: str | None,
    game: str = "com",
) -> dict[str, int | None]:
    store = _store(game)
    await _rpc(
        store["rpc"],
        {
            "p_date": day.isoformat(),
            "p_total": total,
            "p_rounds": rounds,
            "p_user_id": user_id,
            "p_anon_id": anon_id,
        },
    )
    totals = await _select_totals(day, game)
    return ranking(totals, total)


async def day_stats(day: dt.date, game: str = "com") -> dict[str, Any]:
    totals = await _select_totals(day, game)
    return {"plays": len(totals), "buckets": bucket_counts(totals)}


async def user_scores(user_id: str, game: str = "com") -> dict[str, Any]:
    rows = await _select_user_scores(user_id, game)
    scores = [
        {"date": r["date"], "total": int(r["total"]), "rounds": int(r["rounds"])}
        for r in rows
        if "date" in r and "total" in r and "rounds" in r
    ]
    personal_best = max((s["total"] for s in scores), default=None)
    return {"personalBest": personal_best, "scores": scores}


# --- HTTP (mounted by main) -------------------------------------------------

router = APIRouter(tags=["scores"])


class DailyScoreRequest(BaseModel):
    date: str
    total: int = Field(ge=0)
    rounds: int = Field(gt=0)
    anonId: str | None = None
    game: str | None = None


def parse_score_date(date: str) -> dt.date:
    try:
        day = dt.date.fromisoformat(date)
    except ValueError as err:
        raise HTTPException(400, "Expected date=YYYY-MM-DD.") from err
    # Same gate as /api/daily: no far-future dates.
    if day > dt.datetime.now(dt.timezone.utc).date() + dt.timedelta(days=1):
        raise HTTPException(403, "That daily game isn't out yet.")
    return day


@router.post("/api/daily/score")
async def post_daily_score(
    body: DailyScoreRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    """Record today's total (anon and/or signed-in). Keeps the higher total per day."""
    require_configured()
    game = parse_game(body.game)
    day = parse_score_date(body.date)
    schedule = daily_schedule.CAPITAL_DAILY if game == "capitals" else daily_schedule.DAILY
    if day not in schedule:
        raise HTTPException(404, f"No daily game for {day.isoformat()}.")
    expected_rounds = len(schedule[day])
    if body.rounds != expected_rounds:
        raise HTTPException(400, f"Expected {expected_rounds} rounds for this day.")
    max_total = expected_rounds * 100
    if body.total > max_total:
        raise HTTPException(400, f"Total cannot exceed {max_total}.")

    user_id = await user_id_from_bearer(authorization)
    anon_id = (body.anonId or "").strip() or None
    if not user_id and not anon_id:
        raise HTTPException(400, "anonId is required when not signed in.")

    return await upsert_score(
        day=day,
        total=body.total,
        rounds=body.rounds,
        user_id=user_id,
        anon_id=anon_id,
        game=game,
    )


@router.get("/api/daily/stats")
async def get_daily_stats(date: str = "", game: str = "com") -> dict:
    """Play count and score histogram buckets for a day."""
    require_configured()
    day = parse_score_date(date)
    return await day_stats(day, parse_game(game))


@router.get("/api/me/scores")
async def get_my_scores(authorization: str | None = Header(default=None), game: str = "com") -> dict:
    """Signed-in player's past daily totals and personal best."""
    require_configured()
    return await user_scores(await require_user_id(authorization), parse_game(game))
