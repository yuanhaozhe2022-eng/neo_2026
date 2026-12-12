// The voice agent gets the whole dinner as text up front, and only has action tools.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: () => null, length: 0,
};
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true });

const { useCook } = await import("../lib/store");
const { tools } = await import("../lib/voiceTools");
const { CONTEXT_INTRO, currentStepText, fullContext, recipeText, scheduleText, voiceKnows, voiceReady, voiceVariables } = await import("../lib/voiceContext");
const rice = (await import("../lib/demo/rice.json")).default;
const chicken = (await import("../lib/demo/chicken.json")).default;
const broccoli = (await import("../lib/demo/broccoli.json")).default;
type R = Parameters<ReturnType<typeof useCook.getState>["addRecipe"]>[0];
const cook = () => useCook.getState();

beforeEach(async () => {
  mem.clear();
  cook().reset();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T18:00:00"));
  for (const r of [rice, chicken, broccoli]) cook().addRecipe(r as R);
  await cook().setDinner("7pm");
});

describe("what the agent knows from the start", () => {
  it("has every dish, ingredient amount and numbered step, as plain text", () => {
    const v = voiceVariables(cook());
    expect(Object.keys(v)).toEqual(["recipe", "schedule", "current_step", "allergies"]);
    for (const text of Object.values(v)) expect(text).not.toMatch(/[{}[\]"]/); // compact text, not JSON
    expect(v.recipe).toContain("Stovetop white rice (serves 4)");
    expect(v.recipe).toContain("1.5 cup long grain white rice");
    expect(v.recipe).toContain("2 tbsp soy sauce");
    expect(v.recipe).toMatch(/^1\. Stovetop white rice: Rinse 1\.5 cups rice.*\(3 min, hands-on\)$/m);
    expect(v.recipe).toMatch(/^2\. Stovetop white rice: Simmer rice.*\(18 min, waiting\)$/m);
    expect(v.recipe.split("\n\n")).toHaveLength(3);
    expect(v.allergies).toBe("none");
  });

  it("has the schedule with clock times, in order, ending at dinner", () => {
    const lines = scheduleText(cook()).split("\n");
    expect(lines[0]).toBe("6:26 PM Stovetop white rice step 1: Rinse 1.5 cups rice until the water runs clear. (3 min, hands-on)");
    expect(lines).toHaveLength(9);
    expect(lines.at(-1)).toBe("7:00 PM Dinner is ready.");
  });

  it("says where the cook is, before and during cooking", async () => {
    expect(currentStepText(cook())).toMatch(/^Not cooking yet; cooking starts at 6:26 PM. First: Stovetop white rice step 1: Rinse/);
    vi.setSystemTime(new Date("2026-12-12T18:26:00"));
    await cook().startCooking();
    expect(currentStepText(cook())).toMatch(/^Stovetop white rice step 1: Rinse .*\(3 min, hands-on\), planned for 6:26 PM$/);
    cook().setAllergies(["peanuts", " ", "shellfish"]);
    expect(voiceVariables(cook()).allergies).toBe("peanuts, shellfish");
  });
});

describe("tools are actions only", () => {
  it("has exactly the 5 action tools, and the prompt file lists the same ones and the same variables", () => {
    expect(Object.keys(tools).sort()).toEqual(["next_step", "previous_step", "repeat_step", "replan", "resume", "rewrite_step", "set_hands_free"]);
    const md = readFileSync(new URL("../lib/voicePrompt.md", import.meta.url), "utf8");
    for (const name of Object.keys(tools)) expect(md).toContain(`| ${name} |`);
    for (const key of Object.keys(voiceVariables(cook()))) expect(md).toContain(`{{${key}}}`);
    for (const gone of ["get_current_step", "get_next_steps", "ingredient_amount", "how_long_left", "get_amount"]) expect(md).not.toContain(gone);
  });

  it("next_step moves on, and the update the agent gets has the new step and schedule", async () => {
    vi.setSystemTime(new Date("2026-12-12T18:26:00"));
    await cook().startCooking();
    const said = await tools.next_step({});
    expect(said).toMatch(/Next: .*Spicy chicken stir fry/);
    const update = fullContext(cook());
    expect(update).toContain("\nNow: Spicy chicken stir fry step 1: ");
    expect(update).toContain("Rinse 1.5 cups rice until the water runs clear. (3 min, hands-on, done)");
    expect(voiceKnows(cook())).toBe("Stovetop white rice, Spicy chicken stir fry and Steamed broccoli, step 2 of 8");
    expect(await tools.repeat_step({})).toMatch(/Spicy chicken stir fry/);
    expect(await tools.previous_step({})).toMatch(/Back to: .*Rinse/);
  });

  it("a servings change sends the new amounts along", async () => {
    const before = recipeText(cook().recipes);
    cook().scale("rice", 8);
    const after = recipeText(cook().recipes);
    expect(after).not.toBe(before);
    expect(after).toContain("3 cup long grain white rice");
    expect(fullContext(cook())).toContain("Recipe:\nStovetop white rice (serves 8)");
  });
});

describe("the agent can't miss the recipe", () => {
  it("gets everything in 1 update that opens with the instruction", () => {
    const text = fullContext(cook());
    expect(text.startsWith(`${CONTEXT_INTRO}\n\nRecipe:\nStovetop white rice (serves 4)`)).toBe(true);
    expect(CONTEXT_INTRO).toBe("Here is the recipe the user is cooking right now. Use it to answer every question:");
    const v = voiceVariables(cook());
    for (const part of [v.recipe, v.schedule, `Now: ${v.current_step}`, `Allergies: ${v.allergies}`]) expect(text).toContain(part);
  });

  it("won't start without a recipe, and never sends an empty variable", () => {
    expect(voiceReady(cook())).toBe(true);
    cook().reset();
    expect(voiceReady(cook())).toBe(false);
    for (const value of Object.values(voiceVariables(cook()))) expect(value.trim()).not.toBe("");
    expect(voiceVariables(cook()).recipe).toBe("No recipe loaded.");
  });
});
