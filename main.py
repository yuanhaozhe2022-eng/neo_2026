"""Quick Cut backend: recipe import, multi-dish scheduler, re-planning, guardrails, scaling.

No AI in this file. Everything here is plain code so it gives the same answer every time.
Mirrors web/lib/schedule.ts and web/lib/guardrails.ts (same inputs give the same timeline).

Run:  pip install -r requirements.txt && uvicorn main:app --reload --port 8000
Docs: http://localhost:8000/docs
"""

from __future__ import annotations

import ipaddress
import json
import math
import os
import re
import socket
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import AliasChoices, BaseModel, Field

# ---------------------------------------------------------------- data model (mirrors web/lib/types.ts)


class Ingredient(BaseModel):
    name: str
    amount: float | None = None
    unit: str | None = None
    note: str | None = None


class Step(BaseModel):
    id: str
    dish: str
    text: str
    minutes: float
    active: bool
    after: list[str] = Field(default_factory=list)


class Recipe(BaseModel):
    slug: str
    title: str
    servings: float | None = None
    ingredients: list[Ingredient] = Field(default_factory=list)
    steps: list[Step] = Field(default_factory=list)
    sourceUrl: str | None = None


class ScheduledStep(Step):
    start: float  # minutes relative to dinner time, negative (-35 = 35 min before)
    end: float


# ---------------------------------------------------------------- scheduler


def schedule(steps: list[Step]) -> list[ScheduledStep]:
    """Plan backwards from dinner (0). Hands-on steps never overlap; waiting steps overlap anything."""
    succ: dict[str, list[str]] = {s.id: [] for s in steps}
    for s in steps:
        for p in s.after:
            if p not in succ:
                raise ValueError(f"unknown dependency {p} in {s.id}")
            succ[p].append(s.id)

    done: dict[str, ScheduledStep] = {}
    busy: list[tuple[float, float]] = []  # hands-on intervals already placed

    def latest(s: Step) -> float:
        return min([0.0, *(done[i].start for i in succ[s.id])])

    while len(done) < len(steps):
        ready = [s for s in steps if s.id not in done and all(i in done for i in succ[s.id])]
        if not ready:
            raise ValueError("cycle in step dependencies")
        ready.sort(key=lambda s: (-latest(s), -int(s.active)))  # stable, same order as the TS sort
        s = ready[0]
        end = latest(s)
        if s.active:
            moved = True
            while moved:
                moved = False
                for bs, be in busy:
                    if end - s.minutes < be and end > bs:
                        end = bs
                        moved = True
            busy.append((end - s.minutes, end))
        done[s.id] = ScheduledStep(**s.model_dump(), start=end - s.minutes, end=end)

    return sorted(done.values(), key=lambda x: (x.start, x.end))


def replan(
    steps: list[Step],
    dinner_at: datetime,
    now: datetime,
    done_ids: list[str],
    running: dict[str, float],
) -> tuple[list[ScheduledStep], datetime, int]:
    """Schedule the steps that aren't done, starting no earlier than now.

    running = {step id: minutes left} for waiting steps already under way (rice simmering).
    They are treated as starting now with only their remaining minutes, so anything after them
    can't start before they really finish.
    Returns (timeline of remaining steps, dinner time, minutes dinner moved later).
    """
    done = set(done_ids)
    remaining: list[Step] = []
    for s in steps:
        if s.id in done:
            continue
        if s.id in running:
            remaining.append(s.model_copy(update={"minutes": max(1, math.ceil(running[s.id])), "after": []}))
        else:
            remaining.append(s.model_copy(update={"after": [p for p in s.after if p not in done]}))
    if not remaining:
        return [], dinner_at, 0

    timeline = schedule(remaining)
    now_offset = (now - dinner_at).total_seconds() / 60  # negative while dinner is in the future
    earliest = min(t.start for t in timeline)
    shift = max(0, math.ceil(now_offset - earliest))
    return timeline, dinner_at + timedelta(minutes=shift), shift


# ---------------------------------------------------------------- guardrails (mirrors web/lib/guardrails.ts)

BAKING = re.compile(r"\b(bake|baking|oven|dough|batter|cake|bread|cookie|muffin|pastry)\b", re.I)
STRUCTURAL = re.compile(r"\b(flour|baking soda|baking powder|yeast|eggs?|sugar|butter)\b", re.I)


def is_baking(r: Recipe) -> bool:
    return any(BAKING.search(s.text) for s in r.steps)


def check_change(before: Recipe, after: Recipe, allergies: list[str], allowed: list[str] | None = None) -> list[str]:
    """Empty result = safe. `allowed` = ingredients the cook asked to change."""
    allowed = allowed or []
    allergies = [a.strip().lower() for a in allergies if a.strip()]
    problems: list[str] = []
    a = {i.name.strip().lower(): i for i in before.ingredients}
    b = {i.name.strip().lower(): i for i in after.ingredients}
    baking = is_baking(before)

    def ok(name: str) -> bool:
        return any(x.lower() in name for x in allowed)

    for name, ing in b.items():
        if any(al in name for al in allergies):
            problems.append(f"contains an allergen: {name}")
        old = a.get(name)
        if old and old.amount and ing.amount and old.unit == ing.unit and not ok(name):
            ratio = ing.amount / old.amount
            if ratio > 2 or ratio < 0.5:
                problems.append(f"{name} amount changed {ratio:.1f}x")
            if baking and STRUCTURAL.search(name) and ratio != 1:
                problems.append(f"baking ratio changed: {name}")
        if not old and baking and STRUCTURAL.search(name):
            problems.append(f"baking structure changed: added {name}")
        word = name.split(" ")[-1]
        if not any(word in s.text.lower() for s in after.steps):
            problems.append(f"{name} isn't used in any step")
    for name in a:
        if name not in b and baking and STRUCTURAL.search(name) and not ok(name):
            problems.append(f"baking structure changed: removed {name}")
    return problems


# ---------------------------------------------------------------- scaling

NO_STRAIGHT_SCALE = re.compile(r"\b(salt|baking soda|baking powder|yeast|chili|chilli|cayenne|pepper flakes|spice)", re.I)


def scale(recipe: Recipe, servings: float) -> tuple[Recipe, list[str]]:
    if not recipe.servings:
        raise ValueError("recipe has no servings count, can't scale")
    factor = servings / recipe.servings
    ings = [
        i.model_copy(update={"amount": round(i.amount * factor, 2) if i.amount is not None else None})
        for i in recipe.ingredients
    ]
    warnings: list[str] = []
    if factor > 2 or factor < 0.5:
        tricky = [i.name for i in recipe.ingredients if NO_STRAIGHT_SCALE.search(i.name)]
        if tricky:
            warnings.append(
                f"Scaling {factor:.1f}x: {', '.join(tricky)} don't always scale straight. Start with less and taste."
            )
    return recipe.model_copy(update={"servings": servings, "ingredients": ings}), warnings


# ---------------------------------------------------------------- recipe import (JSON-LD)

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36"
LD_RE = re.compile(r"<script[^>]*type=[\"']application/ld\+json[\"'][^>]*>([\s\S]*?)</script>", re.I)


def find_recipe_jsonld(html: str) -> dict | None:
    for m in LD_RE.finditer(html):
        try:
            data = json.loads(m.group(1).strip())
        except json.JSONDecodeError:
            continue
        stack: list[Any] = [data]
        while stack:
            node = stack.pop()
            if isinstance(node, list):
                stack.extend(node)
                continue
            if not isinstance(node, dict):
                continue
            t = node.get("@type")
            if t == "Recipe" or (isinstance(t, list) and "Recipe" in t):
                return node
            if "@graph" in node:
                stack.append(node["@graph"])
    return None


def flatten_steps(ins: Any) -> list[str]:
    if not ins:
        return []
    if isinstance(ins, str):
        return [s.strip() for s in re.split(r"\n+", ins) if s.strip()]
    if isinstance(ins, list):
        return [x for i in ins for x in flatten_steps(i)]
    if isinstance(ins, dict):
        if ins.get("@type") == "HowToSection":
            return flatten_steps(ins.get("itemListElement"))
        if isinstance(ins.get("text"), str):
            return [ins["text"].strip()]
    return []


def to_raw_recipe(node: dict) -> dict:
    y = node.get("recipeYield")
    if isinstance(y, list):
        y = y[0] if y else None
    m = re.match(r"\s*(\d+)", str(y)) if y is not None else None
    rating = node.get("aggregateRating") or {}

    def num(v: Any) -> float | None:
        try:
            return float(str(v).replace(",", ""))
        except (TypeError, ValueError):
            return None

    return {
        "title": str(node.get("name") or "Untitled"),
        "servings": int(m.group(1)) if m else None,
        "ingredients": [str(s).strip() for s in node.get("recipeIngredient") or []],
        "steps": flatten_steps(node.get("recipeInstructions")),
        "rating": num(rating.get("ratingValue")) if isinstance(rating, dict) else None,
        "ratingCount": (num(rating.get("ratingCount")) or num(rating.get("reviewCount"))) if isinstance(rating, dict) else None,
    }


def assert_public_url(url: str) -> None:
    """Block fetches to localhost / private networks (the server fetches any URL a user pastes)."""
    u = urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise HTTPException(400, "only http(s) links")
    try:
        infos = socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80))
    except socket.gaierror:
        raise HTTPException(422, "couldn't find that site")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise HTTPException(400, "that address isn't allowed")


async def fetch_page(url: str) -> httpx.Response:
    async with httpx.AsyncClient(timeout=15, headers={"User-Agent": UA}) as client:
        for _ in range(5):  # follow redirects by hand so every hop gets checked
            assert_public_url(url)
            res = await client.get(url)
            if res.is_redirect and "location" in res.headers:
                url = urljoin(url, res.headers["location"])
                continue
            return res
    raise HTTPException(422, "too many redirects")


# ---------------------------------------------------------------- API

app = FastAPI(title="Quick Cut backend")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)


class ImportBody(BaseModel):
    url: str


class ScheduleBody(BaseModel):
    steps: list[Step]
    # full ISO datetime with timezone, e.g. "2026-12-12T19:00:00-05:00". "dinnerAt" is still accepted.
    dinnerAt: datetime | None = Field(None, validation_alias=AliasChoices("dinner_at", "dinnerAt"))  # if given, clock times are added
    now: datetime | None = None  # if given, dinner is pushed later when the first step is already past


class ReplanBody(BaseModel):
    steps: list[Step]
    dinnerAt: datetime = Field(validation_alias=AliasChoices("dinner_at", "dinnerAt"))  # ISO with timezone
    now: datetime | None = None
    doneIds: list[str] = Field(default_factory=list)
    running: dict[str, float] = Field(default_factory=dict)  # step id -> minutes left


class CheckBody(BaseModel):
    before: Recipe
    after: Recipe
    allergies: list[str] = Field(default_factory=list)
    allowed: list[str] = Field(default_factory=list)


class ScaleBody(BaseModel):
    recipe: Recipe
    servings: float = Field(gt=0)


def with_clock(timeline: list[ScheduledStep], dinner_at: datetime | None) -> list[dict]:
    out = []
    for t in timeline:
        d = t.model_dump()
        if dinner_at:
            d["startAt"] = (dinner_at + timedelta(minutes=t.start)).isoformat()
            d["endAt"] = (dinner_at + timedelta(minutes=t.end)).isoformat()
        out.append(d)
    return out


def aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


@app.get("/health")
def health() -> dict:
    return {"ok": True}


@app.post("/import")
async def import_recipe(body: ImportBody) -> dict:
    res = await fetch_page(body.url)
    if res.status_code >= 400:
        raise HTTPException(422, {"error": f"fetch failed: {res.status_code}", "fallback": "paste"})
    html = res.text
    node = find_recipe_jsonld(html)
    if node:
        return {"source": "jsonld", "recipe": to_raw_recipe(node), "sourceUrl": body.url}
    # fallback: strip tags, the web app sends this text to the LLM (/api/extract)
    text = re.sub(r"<script[\s\S]*?</script>|<style[\s\S]*?</style>", " ", html, flags=re.I)
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text))[:30000]
    return {"source": "needs_llm", "text": text, "sourceUrl": body.url}


@app.post("/schedule")
def schedule_route(body: ScheduleBody) -> dict:
    try:
        if body.dinnerAt and body.now:
            timeline, dinner_at, moved = replan(body.steps, aware(body.dinnerAt), aware(body.now), [], {})
        else:
            timeline, dinner_at, moved = schedule(body.steps), body.dinnerAt, 0
    except ValueError as e:
        raise HTTPException(422, str(e))
    return {"timeline": with_clock(timeline, dinner_at), "dinnerAt": dinner_at, "movedMinutes": moved}


@app.post("/replan")
def replan_route(body: ReplanBody) -> dict:
    try:
        timeline, dinner_at, moved = replan(
            body.steps, aware(body.dinnerAt), aware(body.now or datetime.now(timezone.utc)), body.doneIds, body.running
        )
    except ValueError as e:
        raise HTTPException(422, str(e))
    return {"timeline": with_clock(timeline, dinner_at), "dinnerAt": dinner_at, "movedMinutes": moved}


@app.post("/check")
def check_route(body: CheckBody) -> dict:
    problems = check_change(body.before, body.after, body.allergies, body.allowed)
    return {"ok": not problems, "problems": problems}


@app.post("/scale")
def scale_route(body: ScaleBody) -> dict:
    try:
        recipe, warnings = scale(body.recipe, body.servings)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return {"recipe": recipe, "warnings": warnings}
