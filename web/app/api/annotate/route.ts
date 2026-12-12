// app/api/annotate/route.ts: prompt 2, raw recipe -> timed steps the scheduler can use
import type { RawRecipe } from "@/lib/jsonld";
import { sanitizeSteps } from "@/lib/schedule";
import { fillMinutes } from "@/lib/stepTimes";
import { saveCachedImport } from "@/lib/server/importCache";
import { aiError, askJson } from "@/lib/server/llm";
import { AnnotateSchema, annotatePrompt } from "@/lib/server/prompts";
import type { Recipe } from "@/lib/types";

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "dish";

export async function POST(req: Request) {
  const { raw, slug: wanted, sourceUrl } = (await req.json()) as { raw: RawRecipe; slug?: string; sourceUrl?: string };
  if (!raw?.steps?.length) return Response.json({ error: "recipe has no steps" }, { status: 400 });
  const slug = slugify(wanted ?? raw.title);
  const text = [`Title: ${raw.title}`, `Servings: ${raw.servings ?? "unknown"}`, "Ingredients:", ...raw.ingredients.map(i => `- ${i}`),
    "Steps:", ...raw.steps.map((s, i) => `${i + 1}. ${s}`)].join("\n");
  try {
    const out = await askJson(annotatePrompt(slug, text), AnnotateSchema);
    const recipe: Recipe = {
      slug,
      title: raw.title,
      servings: raw.servings,
      ingredients: out.ingredients.map(i => ({ name: i.name, amount: i.amount ?? null, unit: i.unit, ...(i.note ? { note: i.note } : {}) })),
      // times the recipe doesn't give are filled in code (marked estimated), then cleaned up for the scheduler
      steps: sanitizeSteps(fillMinutes(out.steps.map(s => ({ ...s, dish: slug }))), slug),
      ...(sourceUrl ? { sourceUrl } : {}),
    };
    // a link import that worked is saved for the demo safety cache (see lib/server/importCache.ts)
    if (sourceUrl) await saveCachedImport(sourceUrl, raw, recipe);
    return Response.json({ recipe });
  } catch (e) {
    const { message, status } = aiError(e);
    return Response.json({ error: message }, { status });
  }
}
