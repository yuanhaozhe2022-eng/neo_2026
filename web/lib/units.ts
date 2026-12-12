// lib/units.ts: code does the math, never the AI (trust rule 2)
import type { Ingredient, Recipe } from "./types";

const NO_STRAIGHT_SCALE = /\b(salt|baking soda|baking powder|yeast|chili|chilli|cayenne|pepper flakes|spice)/i;

export function scaleRecipe(recipe: Recipe, servings: number): { recipe: Recipe; warnings: string[] } {
  if (!recipe.servings || servings <= 0) return { recipe, warnings: [] };
  const factor = servings / recipe.servings;
  const ingredients = recipe.ingredients.map(i => ({
    ...i, amount: i.amount == null ? null : Math.round(i.amount * factor * 100) / 100,
  }));
  const warnings: string[] = [];
  if (factor > 2 || factor < 0.5) {
    const tricky = recipe.ingredients.filter(i => NO_STRAIGHT_SCALE.test(i.name)).map(i => i.name);
    if (tricky.length) warnings.push(`Scaling ${factor.toFixed(1)}x: ${tricky.join(", ")} don't always scale straight. Start with less and taste.`);
  }
  return { recipe: { ...recipe, servings, ingredients }, warnings };
}

// unit -> [base unit, factor]. Volume base = ml, mass base = g.
const UNITS: Record<string, [string, number]> = {
  tsp: ["ml", 4.93], teaspoon: ["ml", 4.93], teaspoons: ["ml", 4.93],
  tbsp: ["ml", 14.79], tablespoon: ["ml", 14.79], tablespoons: ["ml", 14.79],
  cup: ["ml", 236.6], cups: ["ml", 236.6], "fl oz": ["ml", 29.57],
  ml: ["ml", 1], l: ["ml", 1000], liter: ["ml", 1000], litre: ["ml", 1000],
  oz: ["g", 28.35], ounce: ["g", 28.35], ounces: ["g", 28.35],
  lb: ["g", 453.6], lbs: ["g", 453.6], pound: ["g", 453.6], pounds: ["g", 453.6],
  g: ["g", 1], gram: ["g", 1], grams: ["g", 1], kg: ["g", 1000],
};

const round = (n: number) => (n >= 100 ? Math.round(n / 5) * 5 : n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);

/** Convert 1 ingredient to metric or imperial. Spoon amounts stay as spoons, they're the same everywhere. */
export function convert(i: Ingredient, to: "metric" | "imperial"): Ingredient {
  const u = i.unit?.toLowerCase();
  if (i.amount == null || !u || !UNITS[u] || /tsp|teaspoon|tbsp|tablespoon/.test(u)) return i;
  const [base, f] = UNITS[u];
  const v = i.amount * f;
  if (to === "metric") {
    if (base === "ml") return { ...i, amount: v >= 1000 ? round(v / 1000) : round(v), unit: v >= 1000 ? "l" : "ml" };
    return { ...i, amount: v >= 1000 ? round(v / 1000) : round(v), unit: v >= 1000 ? "kg" : "g" };
  }
  if (base === "ml") return { ...i, amount: round(v / 236.6), unit: "cup" };
  return v >= 453.6 ? { ...i, amount: round(v / 453.6), unit: "lb" } : { ...i, amount: round(v / 28.35), unit: "oz" };
}

const SPOKEN: Record<string, string> = {
  tsp: "teaspoon", tbsp: "tablespoon", g: "gram", kg: "kilogram", ml: "millilitre", l: "litre",
  oz: "ounce", lb: "pound", lbs: "pound",
};

const fraction = (n: number) => {
  const whole = Math.floor(n), rest = n - whole;
  const f = [[0.25, "a quarter"], [1 / 3, "a third"], [0.5, "a half"], [2 / 3, "two thirds"], [0.75, "three quarters"]]
    .find(([v]) => Math.abs(rest - (v as number)) < 0.04)?.[1];
  if (!rest) return String(whole);
  if (f) return whole ? `${whole} and ${f}` : String(f);
  return String(Math.round(n * 100) / 100);
};

/** "2 tablespoons of soy sauce", for the voice agent to read out. */
export function sayAmount(i: Ingredient): string {
  if (i.amount == null) return `${i.name}${i.note ? `, ${i.note}` : ", no exact amount"}`;
  const unit = i.unit ? SPOKEN[i.unit.toLowerCase()] ?? i.unit : "";
  const plural = unit && i.amount > 1 && !unit.endsWith("s") ? `${unit}s` : unit;
  return `${fraction(i.amount)} ${plural ? `${plural} of ` : ""}${i.name}${i.note ? `, ${i.note}` : ""}`.replace(/\s+/g, " ");
}

export const showAmount = (i: Ingredient) =>
  [i.amount != null ? Math.round(i.amount * 100) / 100 : null, i.unit, i.name].filter(x => x != null && x !== "").join(" ");
