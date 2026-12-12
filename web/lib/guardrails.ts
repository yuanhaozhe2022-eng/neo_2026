// lib/guardrails.ts: runs on every AI change before the cook sees it
import type { Recipe } from "./types";

const BAKING = /\b(bake|baking|oven|dough|batter|cake|bread|cookie|muffin|pastry)\b/i;
const STRUCTURAL = /\b(flour|baking soda|baking powder|yeast|eggs?|sugar|butter)\b/i;

export const isBaking = (r: Recipe) => r.steps.some(s => BAKING.test(s.text));

/** `allowed` = ingredients the cook asked to change ("I only have 300 g chicken"). Empty result = safe. */
export function checkChange(before: Recipe, after: Recipe, allergies: string[], allowed: string[] = []): string[] {
  const problems: string[] = [];
  const byName = (r: Recipe) => new Map(r.ingredients.map(i => [i.name.trim().toLowerCase(), i]));
  const a = byName(before), b = byName(after);
  const baking = isBaking(before);
  const ok = (name: string) => allowed.some(x => name.includes(x.toLowerCase()));
  // a blank allergy entry would match every ingredient, so drop those
  const allergens = allergies.map(al => al.trim().toLowerCase()).filter(Boolean);

  for (const [name, ing] of b) {
    if (allergens.some(al => name.includes(al))) problems.push(`contains an allergen: ${name}`);
    const old = a.get(name);
    if (old?.amount && ing.amount && old.unit === ing.unit && !ok(name)) {
      const ratio = ing.amount / old.amount;
      if (ratio > 2 || ratio < 0.5) problems.push(`${name} amount changed ${ratio.toFixed(1)}x`);
      if (baking && STRUCTURAL.test(name) && ratio !== 1) problems.push(`baking ratio changed: ${name}`);
    }
    if (!old && baking && STRUCTURAL.test(name)) problems.push(`baking structure changed: added ${name}`);
    const word = name.split(" ").pop()!;
    if (!after.steps.some(s => s.text.toLowerCase().includes(word))) problems.push(`${name} isn't used in any step`);
  }
  for (const name of a.keys()) {
    if (!b.has(name) && baking && STRUCTURAL.test(name) && !ok(name)) problems.push(`baking structure changed: removed ${name}`);
  }
  return problems;
}

/** Ingredients the cook named in their problem ("I'm out of eggs" -> eggs), so the check lets those change. */
export function mentionedIngredients(recipe: Recipe, problem: string): string[] {
  const p = problem.toLowerCase();
  return recipe.ingredients
    .map(i => i.name.trim().toLowerCase())
    .filter(name => name.split(/\s+/).some(w => w.length > 2 && (p.includes(w) || p.includes(w.replace(/s$/, "")))));
}

/** Allergens already present in a recipe (code check, no AI), for a warning on import. */
export const allergensIn = (r: Recipe, allergies: string[]) => {
  const al = allergies.map(a => a.trim().toLowerCase()).filter(Boolean);
  return r.ingredients.filter(i => al.some(a => i.name.toLowerCase().includes(a))).map(i => i.name);
};
