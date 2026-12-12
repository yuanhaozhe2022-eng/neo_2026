// app/api/annotate/route.ts: prompt 2, raw recipe -> timed steps the scheduler can use
import type { RawRecipe } from "@/lib/jsonld";
import { sanitizeSteps } from "@/lib/schedule";
import { askJson, LlmError } from "@/lib/server/llm";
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
      ingredients: out.ingredients.map(i => ({ name: i.name, amount: i.amount, unit: i.unit, ...(i.note ? { note: i.note } : {}) })),
      steps: sanitizeSteps(out.steps.map(s => ({ ...s, dish: slug })), slug),
      ...(sourceUrl ? { sourceUrl } : {}),
    };
    return Response.json({ recipe });
  } catch (e) {
    return Response.json({ error: e instanceof LlmError ? e.message : "AI call failed, try again" }, { status: 502 });
  }
}
