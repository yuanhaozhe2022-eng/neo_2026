import { describe, expect, it } from "vitest";
import broccoli from "../lib/demo/broccoli.json";
import chicken from "../lib/demo/chicken.json";
import rice from "../lib/demo/rice.json";
import { checkChange, mentionedIngredients } from "../lib/guardrails";
import { findRecipeJsonLd, toRawRecipe } from "../lib/jsonld";
import { replan, sanitizeSteps, schedule } from "../lib/schedule";
import { parseDinnerTime } from "../lib/time";
import type { Recipe } from "../lib/types";
import { convert, sayAmount, scaleRecipe } from "../lib/units";

const recipes = [rice, chicken, broccoli] as Recipe[];
const steps = recipes.flatMap(r => r.steps);

describe("scheduler", () => {
  it("matches the plan's table (same as main.py)", () => {
    expect(schedule(steps).map(t => [t.start, t.end, t.id])).toEqual([
      [-34, -31, "rice-1"], [-31, -23, "chicken-1"], [-28, -10, "rice-2"], [-23, -8, "chicken-2"],
      [-13, -8, "broccoli-1"], [-10, 0, "rice-3"], [-8, 0, "chicken-3"], [-6, 0, "broccoli-2"],
    ]);
  });
  it("pushes dinner when starting late", () => {
    const dinner = new Date("2026-12-12T19:00:00-05:00");
    const r = replan(steps, dinner, new Date(dinner.getTime() - 20 * 60_000));
    expect(r.movedMinutes).toBe(14);
  });
  it("keeps successors of a running step after it", () => {
    const dinner = new Date("2026-12-12T19:00:00-05:00");
    const r = replan(rice.steps as Recipe["steps"], dinner, new Date(dinner.getTime() - 5 * 60_000), ["rice-1"], { "rice-2": 12 });
    const by = Object.fromEntries(r.timeline.map(t => [t.id, t]));
    expect(by["rice-3"].start).toBeGreaterThanOrEqual(by["rice-2"].end);
    expect(r.dinnerAt.getTime()).toBeGreaterThanOrEqual(dinner.getTime() - 5 * 60_000 + 22 * 60_000);
  });
  it("sanitizes bad AI steps", () => {
    const bad = sanitizeSteps([
      { id: "x-1", dish: "x", text: "Chop onion", minutes: 40, active: true, after: ["x-2"] },
      { id: "x-2", dish: "x", text: "Fry", minutes: 5, active: true, after: ["x-1", "nope"] },
    ], "x");
    expect(bad[0].minutes).toBe(20);
    expect(() => schedule(bad)).not.toThrow();
  });
});

describe("guardrails", () => {
  const cake: Recipe = { slug: "cake", title: "Cake", servings: 8,
    ingredients: [{ name: "flour", amount: 2, unit: "cup" }, { name: "eggs", amount: 2, unit: null }],
    steps: [{ id: "cake-1", dish: "cake", text: "Mix flour and eggs, bake 30 min", minutes: 30, active: false, after: [] }] };
  it("flags allergens, baking changes, unused ingredients; ignores blank allergies", () => {
    const after = { ...cake, ingredients: [{ name: "flour", amount: 3, unit: "cup" }, { name: "eggs", amount: 2, unit: null }, { name: "peanuts", amount: 1, unit: "cup" }] };
    const p = checkChange(cake, after, ["peanut", " "]);
    expect(p).toContain("contains an allergen: peanuts");
    expect(p).toContain("baking ratio changed: flour");
    expect(p).toContain("peanuts isn't used in any step");
    expect(checkChange(cake, cake, ["", "shellfish"])).toEqual([]);
  });
  it("lets the cook change what they named", () => {
    expect(mentionedIngredients(cake, "I'm out of eggs")).toEqual(["eggs"]);
    const noEggs = { ...cake, ingredients: [cake.ingredients[0], { name: "ground flaxseed", amount: 2, unit: "tbsp" }],
      steps: [{ ...cake.steps[0], text: "Mix flour and flaxseed gel, bake 30 min" }] };
    expect(checkChange(cake, noEggs, [], ["eggs"])).toEqual([]);
  });
});

describe("units and time", () => {
  it("scales with plain math and warns past 2x", () => {
    const { recipe, warnings } = scaleRecipe(rice as Recipe, 12);
    expect(recipe.ingredients[0].amount).toBe(4.5);
    expect(warnings[0]).toMatch(/salt/);
  });
  it("converts and speaks amounts", () => {
    expect(convert({ name: "chicken", amount: 600, unit: "g" }, "imperial")).toMatchObject({ unit: "lb", amount: 1.3 });
    expect(sayAmount({ name: "soy sauce", amount: 2, unit: "tbsp" })).toBe("2 tablespoons of soy sauce");
    expect(sayAmount({ name: "rice", amount: 1.5, unit: "cup" })).toBe("1 and a half cups of rice");
  });
  it("parses dinner times", () => {
    const now = new Date("2026-12-12T15:00:00");
    expect(parseDinnerTime("7pm", now)!.getHours()).toBe(19);
    expect(parseDinnerTime("7:30", now)!.getMinutes()).toBe(30);
    expect(parseDinnerTime("19:00", now)!.getHours()).toBe(19);
    expect(parseDinnerTime("in 45 minutes", now)!.getTime() - now.getTime()).toBe(45 * 60_000);
    expect(parseDinnerTime("banana", now)).toBeNull();
  });
});

describe("json-ld", () => {
  it("reads a recipe from @graph with rating", () => {
    const html = `<script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":["Recipe"],"name":"Soup","recipeYield":["4 servings"],
      "recipeIngredient":[" 1 onion "],"recipeInstructions":[{"@type":"HowToSection","itemListElement":[{"@type":"HowToStep","text":"Chop."}]}],
      "aggregateRating":{"ratingValue":"4.8","ratingCount":"2,300"}}]}</script>`;
    expect(toRawRecipe(findRecipeJsonLd(html))).toEqual({ title: "Soup", servings: 4, ingredients: ["1 onion"], steps: ["Chop."], rating: 4.8, ratingCount: 2300 });
  });
});
