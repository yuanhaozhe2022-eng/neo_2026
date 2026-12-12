import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

import main
from main import Recipe, check_change, replan, scale, schedule

DEMO = Path(__file__).resolve().parent.parent / "web" / "lib" / "demo"


def demo(name: str) -> Recipe:
    return Recipe(**json.loads((DEMO / f"{name}.json").read_text()))


def all_steps():
    return [s for n in ("rice", "chicken", "broccoli") for s in demo(n).steps]


def test_schedule_matches_plan_table():
    got = [(t.start, t.end, t.id) for t in schedule(all_steps())]
    assert got == [
        (-34, -31, "rice-1"),
        (-31, -23, "chicken-1"),
        (-28, -10, "rice-2"),
        (-23, -8, "chicken-2"),
        (-13, -8, "broccoli-1"),
        (-10, 0, "rice-3"),
        (-8, 0, "chicken-3"),
        (-6, 0, "broccoli-2"),
    ]


def test_hands_never_overlap():
    active = sorted((t.start, t.end) for t in schedule(all_steps()) if t.active)
    for (_, e1), (s2, _) in zip(active, active[1:]):
        assert e1 <= s2


def test_replan_on_time_keeps_dinner():
    dinner = datetime(2026, 12, 12, 19, 0, tzinfo=timezone.utc)
    timeline, new_dinner, moved = replan(all_steps(), dinner, dinner - timedelta(minutes=40), [], {})
    assert moved == 0 and new_dinner == dinner
    assert min(t.start for t in timeline) == -34


def test_replan_late_start_pushes_dinner():
    dinner = datetime(2026, 12, 12, 19, 0, tzinfo=timezone.utc)
    _, new_dinner, moved = replan(all_steps(), dinner, dinner - timedelta(minutes=20), [], {})
    assert moved == 14 and new_dinner == dinner + timedelta(minutes=14)


def test_replan_running_step_blocks_successor():
    dinner = datetime(2026, 12, 12, 19, 0, tzinfo=timezone.utc)
    now = dinner - timedelta(minutes=5)
    # rice rinsed, simmer has 12 min left: rest (10) must wait, so dinner moves to at least now+22
    steps = demo("rice").steps
    timeline, new_dinner, moved = replan(steps, dinner, now, ["rice-1"], {"rice-2": 12})
    assert new_dinner >= now + timedelta(minutes=22)
    by_id = {t.id: t for t in timeline}
    assert by_id["rice-3"].start >= by_id["rice-2"].end


def test_check_catches_allergen_and_baking():
    before = Recipe(
        slug="cake", title="Cake", servings=8,
        ingredients=[{"name": "flour", "amount": 2, "unit": "cup"}, {"name": "sugar", "amount": 1, "unit": "cup"}],
        steps=[{"id": "cake-1", "dish": "cake", "text": "Mix flour and sugar, bake 30 min", "minutes": 30, "active": False, "after": []}],
    )
    after = before.model_copy(deep=True)
    after.ingredients[1].amount = 1.5
    after.ingredients.append(main.Ingredient(name="peanuts", amount=0.5, unit="cup"))
    problems = check_change(before, after, ["peanut", " "])
    assert "contains an allergen: peanuts" in problems
    assert "baking ratio changed: sugar" in problems
    assert "peanuts isn't used in any step" in problems
    assert check_change(before, before, ["peanut"]) == []


def test_scale_warns_past_2x():
    r, warnings = scale(demo("rice"), 12)
    assert r.ingredients[0].amount == 4.5
    assert warnings and "salt" in warnings[0]


def test_api_endpoints():
    c = TestClient(main.app)
    assert c.get("/health").json() == {"ok": True}
    steps = [s.model_dump() for s in all_steps()]
    r = c.post("/schedule", json={"steps": steps, "dinnerAt": "2026-12-12T19:00:00-05:00"}).json()
    assert r["timeline"][0]["startAt"].startswith("2026-12-12T18:26")
    r = c.post("/replan", json={"steps": steps, "dinnerAt": "2026-12-12T19:00:00-05:00",
                                "now": "2026-12-12T18:40:00-05:00", "doneIds": []}).json()
    assert r["movedMinutes"] == 14
    assert c.post("/import", json={"url": "http://127.0.0.1/admin"}).status_code == 400
    # the app sends dinner_at with the timezone, and dates a day or more out
    r = c.post("/replan", json={"steps": steps, "dinner_at": "2026-12-13T19:00:00-05:00",
                                "now": "2026-12-12T18:40:00-05:00", "doneIds": []}).json()
    assert r["movedMinutes"] == 0 and r["dinnerAt"].startswith("2026-12-13T19:00:00")
    assert c.post("/schedule", json={"steps": steps, "dinner_at": "2026-12-13T19:00:00-05:00"}).json()["timeline"][0]["startAt"].startswith("2026-12-13T18:26")


def test_jsonld_parsing():
    html = """<script type="application/ld+json">{"@graph":[{"@type":"WebPage"},
      {"@type":["Recipe"],"name":"Soup","recipeYield":["4 servings"],"recipeIngredient":[" 1 onion "],
       "recipeInstructions":[{"@type":"HowToSection","itemListElement":[{"@type":"HowToStep","text":"Chop."}]}],
       "aggregateRating":{"ratingValue":"4.8","ratingCount":"2,300"}}]}</script>"""
    raw = main.to_raw_recipe(main.find_recipe_jsonld(html))
    assert raw == {"title": "Soup", "servings": 4, "ingredients": ["1 onion"], "steps": ["Chop."],
                   "rating": 4.8, "ratingCount": 2300}
