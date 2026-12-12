// lib/jsonld.ts
/* eslint-disable @typescript-eslint/no-explicit-any -- JSON-LD from recipe sites has no fixed shape */
export type RawRecipe = {
  title: string;
  servings: number | null;
  ingredients: string[];
  steps: string[];
  rating?: number | null;       // aggregateRating.ratingValue
  ratingCount?: number | null;  // aggregateRating.ratingCount
  image?: string | null;        // the recipe's own photo: JSON-LD image, else the page's og:image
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
    image: imageUrl(node.image),
  };
}

/** JSON-LD image is a URL, an ImageObject, or a list of either. Only absolute http(s) URLs are kept. */
export function imageUrl(img: any): string | null {
  if (!img) return null;
  if (Array.isArray(img)) { for (const i of img) { const u = imageUrl(i); if (u) return u; } return null; }
  const u = typeof img === "string" ? img : typeof img.url === "string" ? img.url : typeof img.contentUrl === "string" ? img.contentUrl : null;
  return u && /^https?:\/\//i.test(u.trim()) ? u.trim() : null;
}

/** The page's og:image (or twitter:image), made absolute against the page URL. */
export function pageImage(html: string, pageUrl?: string): string | null {
  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const want of ["og:image", "og:image:url", "og:image:secure_url", "twitter:image"]) {
    for (const m of metas) {
      const prop = m.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
      const content = m.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1];
      if (prop !== want || !content) continue;
      try {
        const u = new URL(content.replace(/&amp;/g, "&"), pageUrl);
        if (u.protocol === "http:" || u.protocol === "https:") return u.href;
      } catch { /* not a URL */ }
    }
  }
  return null;
}

export const pageText = (html: string) =>
  html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 30000);
