// lib/jsonld.ts
/* eslint-disable @typescript-eslint/no-explicit-any -- JSON-LD from recipe sites has no fixed shape */
export type RawRecipe = {
  title: string;
  servings: number | null;
  ingredients: string[];
  steps: string[];
  rating?: number | null;       // aggregateRating.ratingValue
  ratingCount?: number | null;  // aggregateRating.ratingCount
};

export function findRecipeJsonLd(html: string): any | null {
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    let data: any;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const stack: any[] = [data];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node)) { stack.push(...node); continue; }
      const t = node["@type"];
      if (t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"))) return node;
      if (node["@graph"]) stack.push(node["@graph"]);
    }
  }
  return null;
}

function flattenSteps(ins: any): string[] {
  if (!ins) return [];
  if (typeof ins === "string") return ins.split(/\n+/).map(s => s.trim()).filter(Boolean);
  if (Array.isArray(ins)) return ins.flatMap(flattenSteps);
  if (ins["@type"] === "HowToSection") return flattenSteps(ins.itemListElement);
  if (typeof ins.text === "string") return [ins.text.trim()];
  return [];
}

const num = (v: any) => {
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

export function toRawRecipe(node: any): RawRecipe {
  const y = Array.isArray(node.recipeYield) ? node.recipeYield[0] : node.recipeYield;
  const servings = y != null ? parseInt(String(y), 10) || null : null;
  const r = node.aggregateRating ?? {};
  return {
    title: String(node.name ?? "Untitled"),
    servings,
    ingredients: (node.recipeIngredient ?? []).map((s: string) => String(s).trim()),
    steps: flattenSteps(node.recipeInstructions),
    rating: num(r.ratingValue),
    ratingCount: num(r.ratingCount) ?? num(r.reviewCount),
  };
}

export const pageText = (html: string) =>
  html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 30000);
