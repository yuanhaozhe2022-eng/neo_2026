import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as annotate } from "../app/api/annotate/route";
import { POST as extract } from "../app/api/extract/route";
import { POST as rewrite } from "../app/api/rewrite/route";
import { replan, schedule } from "../lib/schedule";
import { fillMinutes, isEstimated, isWaitingText, minutesInText, minutesLabel, timelineMinutesLabel } from "../lib/stepTimes";
import type { Recipe } from "../lib/types";

describe("times written in step text", () => {
  it.each([
    ["Simmer 10 minutes", 10],
    ["Bake for 1 hour", 60],
    ["Microwave 30 sec", 1],
    ["Cook 5-7 min, stirring", 7],
    ["Cook 5–7 minutes", 7],
    ["Roast 20 to 25 minutes", 25],
    ["Braise 1 hour 15 minutes", 75],
    ["Rest 1 hour and 30 minutes", 90],
    ["Steep 2.5 min", 3],
    ["Boil 2 hrs", 120],
    ["Simmer 10 minutes, then stir in 2 cups broth and cook 5 minutes more", 10], // the first time only
  ])("%s -> %i", (text, minutes) => expect(minutesInText(text)).toBe(minutes));

  it.each(["Chop 2 medium onions", "Add 8 servings of rice", "Heat a 12-inch skillet", "Season to taste"])("%s has no time", text =>
    expect(minutesInText(text)).toBeNull());

  it("spots waiting steps, but not 'the rest of the oil'", () => {
    for (const t of ["Simmer gently", "Bake until golden", "Let the dough rest", "Rest for an hour", "Marinate the chicken", "Chill the dough", "Bring to a boil"])
      expect(isWaitingText(t), t).toBe(true);
    for (const t of ["Add the rest of the oil", "Chop the onion", "Stir in the soy sauce", "Serve"]) expect(isWaitingText(t), t).toBe(false);
  });

  it("fills only missing times, and marks them estimated", () => {
    const base = { dish: "d", active: true, after: [] as string[] };
    const out = fillMinutes([
      { ...base, id: "1", text: "Chop the onion", minutes: null },          // hands-on default
      { ...base, id: "2", text: "Simmer the sauce", minutes: undefined, active: false }, // waiting default
      { ...base, id: "3", text: "Bake 25-30 minutes" },                    // time in the text
      { ...base, id: "4", text: "Fry 5 minutes", minutes: 8 },             // the model's number is kept
    ]);
    expect(out.map(s => [s.minutes, isEstimated(s)])).toEqual([[2, true], [10, true], [30, true], [8, false]]);
    expect(minutesLabel(out[0])).toBe("about 2 min");
    expect(minutesLabel(out[3])).toBe("8 min");
  });
});

// ------------------------------------------------------------------ the import routes with a fake Ollama

const replies: unknown[] = [];
beforeEach(() => {
  replies.length = 0;
  vi.stubEnv("LLM_PROVIDER", "ollama");
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const content = replies.shift();
    if (content === undefined) return Response.json({ error: { message: "test: no fake reply queued" } }, { status: 500 });
    // report a realistic prompt size (about 4 characters a token), so the "prompt was cut" check stays quiet
    const promptTokens = Math.ceil(String(init.body).length / 4);
    return Response.json({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: promptTokens } });
  });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const post = (handler: (r: Request) => Promise<Response>, body: unknown) =>
  handler(new Request("http://test/api", { method: "POST", body: JSON.stringify(body) }));

const raw = {
  title: "Weeknight pasta", servings: 2, ingredients: ["200 g spaghetti", "2 cloves garlic", "2 tbsp olive oil"],
  steps: ["Boil the pasta 9 minutes.", "Slice the garlic.", "Cook the garlic in the oil 5-7 minutes.", "Toss and serve."],
};

describe("import with steps that have no time", () => {
  it("succeeds, fills the gaps, and the scheduler runs", async () => {
    // what qwen2.5:7b actually sends: null minutes, missing minutes, a numeric string, a range in the text
    replies.push({
      ingredients: [
        { name: "spaghetti", amount: "200", unit: "g", note: null },
        { name: "garlic", amount: 2, unit: "clove", note: "sliced" },
        { name: "olive oil", amount: null, unit: "tbsp", note: null },
      ],
      steps: [
        { id: "weeknight-pasta-1", text: "Boil the pasta", minutes: "9", active: false, after: [] },
        { id: "weeknight-pasta-2", text: "Slice 2 cloves garlic", minutes: null, active: true, after: [] },
        { id: "weeknight-pasta-3", text: "Cook the garlic in the oil 5-7 minutes", minutes: null, active: true, after: ["weeknight-pasta-2"] },
        { id: "weeknight-pasta-4", text: "Simmer the sauce", active: false, after: ["weeknight-pasta-3"] }, // minutes missing
        { id: "weeknight-pasta-5", text: "Toss the pasta with the sauce and serve", minutes: null, active: true, after: ["weeknight-pasta-1", "weeknight-pasta-4"] },
      ],
    });
    const res = await post(annotate, { raw });
    expect(res.status).toBe(200);
    const { recipe } = (await res.json()) as { recipe: Recipe };

    expect(recipe.ingredients.map(i => i.amount)).toEqual([200, 2, null]);
    expect(recipe.steps.map(s => [s.minutes, isEstimated(s)])).toEqual([
      [9, false],  // "9" from the model, converted
      [2, true],   // hands-on, no time: 2
      [7, true],   // "5-7 minutes": the upper number
      [10, true],  // waiting, no time: 10
      [2, true],
    ]);

    // the scheduler still runs on it, and hands-on steps don't overlap
    const timeline = schedule(recipe.steps);
    expect(timeline).toHaveLength(5);
    const hands = timeline.filter(t => t.active).sort((a, b) => a.start - b.start);
    for (let i = 1; i < hands.length; i++) expect(hands[i].start).toBeGreaterThanOrEqual(hands[i - 1].end);
    const now = new Date("2026-12-12T17:00:00");
    const r = replan(recipe.steps, new Date("2026-12-12T19:00:00"), now, [], {});
    expect(r.timeline.length).toBe(5);
    expect(r.movedMinutes).toBe(0);
    expect(timelineMinutesLabel(r.timeline.find(t => t.id === "weeknight-pasta-4")!, [recipe])).toBe("about 10 min");
  });

  it("paste-text extract accepts a missing or string servings", async () => {
    replies.push({ title: "Fried rice", servings: "2", ingredients: ["3 cups rice"], steps: ["Fry the rice."], error: null });
    expect(await (await post(extract, { text: "Fried rice ..." })).json()).toMatchObject({ recipe: { title: "Fried rice", servings: 2 } });
    replies.push({ title: "Fried rice", ingredients: ["3 cups rice"], steps: ["Fry the rice."], error: null });
    expect(await (await post(extract, { text: "Fried rice ..." })).json()).toMatchObject({ recipe: { servings: null } });
  });

  it("mid-cook rewrite fills new steps' times and the guardrails still run", async () => {
    const recipe: Recipe = {
      slug: "soup", title: "Soup", servings: 2,
      ingredients: [{ name: "onion", amount: 1, unit: null }, { name: "salt", amount: 1, unit: "tsp" }],
      steps: [
        { id: "soup-1", dish: "soup", text: "Chop the onion", minutes: 3, active: true, after: [] },
        { id: "soup-2", dish: "soup", text: "Add 1 tsp salt and simmer 20 minutes", minutes: 20, active: false, after: ["soup-1"] },
      ],
    };
    replies.push({
      say: "Add water to fix the salt.",
      ingredients: [{ name: "onion", amount: 1, unit: null, note: null }, { name: "salt", amount: "1", unit: "tsp", note: null }],
      steps: [
        { id: "soup-2", text: "Add 1 tsp salt and simmer 20 minutes", minutes: 20, active: false, after: ["soup-1"] },
        { id: "soup-r1", text: "Stir in 1 cup water and simmer", minutes: null, active: false, after: ["soup-2"] },
      ],
    });
    const out = await (await post(rewrite, { recipe, doneIds: ["soup-1"], currentStepId: "soup-2", problem: "it's too salty", allergies: [] })).json();
    expect(out.ok).toBe(true);
    expect(out.recipe.steps.map((s: { id: string; minutes: number; estimated?: boolean }) => [s.id, s.minutes, s.estimated ?? false]))
      .toEqual([["soup-1", 3, false], ["soup-2", 20, false], ["soup-r1", 10, true]]);

    // the guardrails are unchanged: with an onion allergy the same answer is refused, retried once, then given up
    const answer = {
      say: "Add water to fix the salt.",
      ingredients: [{ name: "onion", amount: 1, unit: null, note: null }, { name: "salt", amount: 1, unit: "tsp", note: null }],
      steps: [{ id: "soup-r1", text: "Stir in 1 cup water and simmer", minutes: null, active: false, after: [] }],
    };
    replies.push(answer, answer);
    const bad = await (await post(rewrite, { recipe, doneIds: ["soup-1"], problem: "it's too salty", allergies: ["onion"] })).json();
    expect(bad).toMatchObject({ ok: false, say: "I couldn't change this safely, so I kept the original recipe." });
    expect(bad.problems).toContain("contains an allergen: onion");
    expect(replies).toHaveLength(0);
  });
});
