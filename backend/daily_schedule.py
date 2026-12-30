"""Hand-picked daily rounds from `data/daily.csv`.

Loaded once at import so typos fail fast on API startup.
"""

from __future__ import annotations

import csv
import datetime as dt
import json
from pathlib import Path

import capitals as capital_data
import history
import metrics as metric_data
from territories import TERRITORIES_BY_ID

DATA_DIR = Path(__file__).parent / "data"
ANSWERS: dict[str, dict] = json.loads((DATA_DIR / "answers.json").read_text())["answers"]

# Fixed daily slots: Easy → State → Medium → Hard → Misc.
DAILY_TYPES = ("easy", "state", "medium", "hard", "misc")
DAILY_TYPE_LABELS = {
    "easy": "Easy",
    "state": "State",
    "medium": "Medium",
    "hard": "Hard",
    "misc": "Misc",
}


def load_daily() -> dict[dt.date, list[dict]]:
    """Hand-picked rounds: Easy, State, Medium, Hard, Misc.

    Easy/Medium/Hard also consider outline shape: compact/rounded/simple
    islands are easier; long asymmetric countries and archipelagos are harder
    (even when famous). See README and .cursor/rules/daily-difficulty.mdc.

    Misc can optionally time-travel (`misc_year`) OR use a present-day metric
    (`misc_metric`: forest / lights / cows) — not both.
    """
    schedule: dict[dt.date, list[dict]] = {}
    with open(DATA_DIR / "daily.csv", newline="") as f:
        for row in csv.DictReader(f):
            day = dt.date.fromisoformat(row["date"])
            if day in schedule:
                raise ValueError(f"daily.csv: {day} is listed twice")
            year_raw = (row.get("misc_year") or "").strip()
            misc_year = int(year_raw) if year_raw else None
            metric_raw = (row.get("misc_metric") or "").strip().lower()
            misc_metric = metric_data.normalize_metric(metric_raw) if metric_raw else "population"
            if misc_year is not None and misc_metric != "population":
                raise ValueError(f"daily.csv {day}: misc can't have both a year and a metric")
            if misc_year is not None and misc_year not in history.SNAPSHOTS:
                raise ValueError(f"daily.csv {day}: unknown misc year {misc_year}")
            if misc_metric != "population" and not metric_data.metric_available(misc_metric):
                raise ValueError(f"daily.csv {day}: metric {misc_metric} has no data built")
            ids = [(row.get(kind) or "").strip() for kind in DAILY_TYPES]
            # Capitals Day #0 can repeat one country in every slot, including State.
            same_country = len(set(ids)) == 1 and ids[0] != ""
            rounds = []
            for kind, territory_id in zip(DAILY_TYPES, ids):
                if not territory_id:
                    raise ValueError(f"daily.csv {day}: missing {kind} round")
                year = misc_year if kind == "misc" else None
                metric = misc_metric if kind == "misc" else "population"
                if year is None:
                    t = TERRITORIES_BY_ID.get(territory_id)
                    if t is None:
                        raise ValueError(f"daily.csv {day}: unknown territory {territory_id}")
                    if metric_data.answer_for(metric, territory_id, ANSWERS) is None:
                        raise ValueError(f"daily.csv {day}: no {metric} data for {territory_id}")
                    if same_country:
                        if "Countries" not in t.categories:
                            raise ValueError(f"daily.csv {day}: {territory_id} is not a country")
                    else:
                        if kind == "state" and "US States" not in t.categories:
                            raise ValueError(f"daily.csv {day}: {territory_id} is not a US state")
                        if kind in ("easy", "medium", "hard") and "Countries" not in t.categories:
                            raise ValueError(f"daily.csv {day}: {territory_id} is not a country")
                elif history.entry(year, territory_id) is None:
                    raise ValueError(f"daily.csv {day}: no {territory_id} in {year}")
                rounds.append({"type": kind, "id": territory_id, "year": year, "metric": metric})
            schedule[day] = rounds
    return schedule


def load_capital_daily() -> dict[dt.date, list[dict]]:
    """Hand-picked Capitals Daily rounds: Easy, State, Medium, Hard, Misc.

    Present-day only. Misc may be a country, Canadian province, or UK nation.
    Continents are never scheduled.
    """
    schedule: dict[dt.date, list[dict]] = {}
    path = DATA_DIR / "daily_capitals.csv"
    if not path.exists():
        return schedule
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            day = dt.date.fromisoformat(row["date"])
            if day in schedule:
                raise ValueError(f"daily_capitals.csv: {day} is listed twice")
            ids = [(row.get(kind) or "").strip() for kind in DAILY_TYPES]
            same_country = len(set(ids)) == 1 and ids[0] != ""
            rounds = []
            for kind, territory_id in zip(DAILY_TYPES, ids):
                if not territory_id:
                    raise ValueError(f"daily_capitals.csv {day}: missing {kind} round")
                t = TERRITORIES_BY_ID.get(territory_id)
                if t is None:
                    raise ValueError(f"daily_capitals.csv {day}: unknown territory {territory_id}")
                if t.source == "continent":
                    raise ValueError(f"daily_capitals.csv {day}: continents are not in Capitals")
                if capital_data.capital_for(territory_id) is None:
                    raise ValueError(f"daily_capitals.csv {day}: no capital for {territory_id}")
                if same_country:
                    if "Countries" not in t.categories:
                        raise ValueError(f"daily_capitals.csv {day}: {territory_id} is not a country")
                else:
                    if kind == "state" and "US States" not in t.categories:
                        raise ValueError(f"daily_capitals.csv {day}: {territory_id} is not a US state")
                    if kind in ("easy", "medium", "hard") and "Countries" not in t.categories:
                        raise ValueError(f"daily_capitals.csv {day}: {territory_id} is not a country")
                rounds.append({"type": kind, "id": territory_id, "year": None, "metric": "capital"})
            schedule[day] = rounds
    return schedule


DAILY = load_daily()
DAILY_START = min(DAILY, default=dt.date.today())
CAPITAL_DAILY = load_capital_daily()
CAPITAL_DAILY_START = min(CAPITAL_DAILY, default=DAILY_START)

# From this date, both games must be scheduled, with no shared territories.
DISTINCT_GAMES_FROM = dt.date(2026, 12, 24)


def _assert_distinct_same_day() -> None:
    days = {day for day in DAILY if day >= DISTINCT_GAMES_FROM} | {
        day for day in CAPITAL_DAILY if day >= DISTINCT_GAMES_FROM
    }
    for day in sorted(days):
        com = DAILY.get(day)
        cap = CAPITAL_DAILY.get(day)
        if com is None or cap is None:
            missing = "Countries-CoM" if com is None else "Countries-Cap"
            raise ValueError(f"{day}: {missing} daily is not scheduled")
        shared = {row["id"] for row in com} & {row["id"] for row in cap}
        if shared:
            names = ", ".join(sorted(shared))
            raise ValueError(f"{day}: Countries-Cap repeats Countries-CoM territories: {names}")


_assert_distinct_same_day()
