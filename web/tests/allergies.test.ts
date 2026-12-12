// The allergy list: add, ignore duplicates, delete, undo, survive a reload, and the guardrails use it.
import { beforeEach, describe, expect, it } from "vitest";

const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: () => null, length: 0,
};
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true });

const { useCook, hydrateAllergies } = await import("../lib/store");
const { ALLERGY_KEY, allergiesHit, loadAllergyList, migrateAllergies } = await import("../lib/allergies");
const { allergensIn, checkChange } = await import("../lib/guardrails");
const { voiceVariables } = await import("../lib/voiceContext");
const chicken = (await import("../lib/demo/chicken.json")).default;
type R = Parameters<ReturnType<typeof useCook.getState>["addRecipe"]>[0];
const cook = () => useCook.getState();
const saved = () => JSON.parse(mem.get(ALLERGY_KEY) ?? "null");

beforeEach(() => {
  mem.clear();
  cook().reset();
  cook().setAllergies([]);
});

describe("the list", () => {
  it("adds newest first, keeps the cook's spelling, and ignores duplicates and blanks", () => {
    cook().addAllergy("  Peanuts ");
    cook().addAllergy("sesame");
    expect(cook().allergies).toEqual(["sesame", "Peanuts"]);
    expect(cook().addAllergy("PEANUTS")).toBe("PEANUTS is already on your list.");
    expect(cook().addAllergy("   ")).toBe("Type an allergy first.");
    cook().addAllergy("tree   nuts");
    expect(cook().allergies).toEqual(["tree nuts", "sesame", "Peanuts"]);
    expect(saved()).toEqual(["tree nuts", "sesame", "Peanuts"]);
  });

  it("deletes right away, and Undo puts it back where it was", () => {
    for (const a of ["peanuts", "milk", "sesame"]) cook().addAllergy(a); // sesame, milk, peanuts
    const at = cook().removeAllergy("Milk");
    expect(at).toBe(1);
    expect(cook().allergies).toEqual(["sesame", "peanuts"]);
    expect(saved()).toEqual(["sesame", "peanuts"]);
    cook().undoRemoveAllergy("milk", at);
    expect(cook().allergies).toEqual(["sesame", "milk", "peanuts"]);
    expect(cook().removeAllergy("cilantro")).toBe(-1);
  });

  it("survives a reload, and clearing the dinner doesn't clear it", () => {
    cook().addAllergy("shellfish");
    useCook.setState({ allergies: [] }); // a fresh page
    hydrateAllergies();
    expect(cook().allergies).toEqual(["shellfish"]);
    cook().reset();
    expect(cook().allergies).toEqual(["shellfish"]);
    expect(JSON.parse(mem.get("cook.session.v1") ?? "{}").state?.allergies).toBeUndefined(); // only 1 saved copy
  });

  it("migrates whatever was saved before", () => {
    expect(migrateAllergies('["peanut", " ", "Sesame", "sesame"]')).toEqual(["peanut", "Sesame"]);
    expect(migrateAllergies("peanut, shellfish ,")).toEqual(["peanut", "shellfish"]);
    expect(migrateAllergies(["eggs, milk", 3, null])).toEqual(["eggs", "milk"]);
    expect(migrateAllergies({ nope: true })).toEqual([]);
    mem.clear();
    mem.set("cook.session.v1", JSON.stringify({ state: { allergies: ["soy"] } })); // an old version kept them in the session
    expect(loadAllergyList()).toEqual(["soy"]);
  });
});

describe("guardrails use the list", () => {
  const before = { slug: "x", title: "Toast", servings: 2, ingredients: [{ name: "bread", amount: 2, unit: null }], steps: [{ id: "x-1", dish: "x", text: "Spread the bread.", minutes: 2, active: true, after: [] }] };
  const after = { ...before, ingredients: [...before.ingredients, { name: "peanut butter", amount: 2, unit: "tbsp" }],
    steps: [{ ...before.steps[0], text: "Spread the peanut butter on the bread." }] };

  it("catches an allergen from the list, and stops once it's deleted", () => {
    cook().addAllergy("Peanuts");
    expect(checkChange(before, after, cook().allergies)).toContain("contains an allergen: peanut butter");
    expect(allergensIn(after, cook().allergies)).toEqual(["peanut butter"]);
    cook().removeAllergy("peanuts");
    expect(checkChange(before, after, cook().allergies)).not.toContain("contains an allergen: peanut butter");
    expect(allergensIn(after, cook().allergies)).toEqual([]);
  });

  it("matches singulars and the common groups, not look-alikes", () => {
    expect(allergiesHit("2 large eggs", ["eggs"])).toEqual(["eggs"]);
    expect(allergiesHit("egg", ["Eggs"])).toEqual(["Eggs"]);
    expect(allergiesHit("eggplant", ["eggs"])).toEqual([]);
    expect(allergiesHit("sliced almonds", ["tree nuts"])).toEqual(["tree nuts"]);
    expect(allergiesHit("all-purpose flour", ["wheat/gluten"])).toEqual(["wheat/gluten"]);
    expect(allergiesHit("rice flour", ["wheat/gluten"])).toEqual([]);
    expect(allergiesHit("parmesan cheese", ["milk"])).toEqual(["milk"]);
    expect(allergiesHit("peanut butter", ["milk"])).toEqual([]);
    expect(allergiesHit("coconut milk", ["milk"])).toEqual([]);
    expect(allergiesHit("shrimp", ["shellfish"])).toEqual(["shellfish"]);
    expect(allergiesHit("toasted sesame oil", ["sesame"])).toEqual(["sesame"]);
    expect(allergiesHit("fresh cilantro", ["Cilantro"])).toEqual(["Cilantro"]);
  });

  it("re-checks tonight's dishes as soon as the list changes, and the voice agent sees the new list", () => {
    cook().addRecipe(chicken as R);
    expect(cook().addAllergy("soy")).toMatch(/^Added soy\. Careful: Spicy chicken stir fry has soy sauce/);
    expect(allergensIn(cook().recipes[0], cook().allergies)).toContain("soy sauce");
    expect(voiceVariables(cook()).allergies).toBe("soy");
    cook().removeAllergy("soy");
    expect(allergensIn(cook().recipes[0], cook().allergies)).toEqual([]);
    expect(voiceVariables(cook()).allergies).toBe("none");
  });
});
