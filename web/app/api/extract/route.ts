// app/api/extract/route.ts: prompt 1, for pages without JSON-LD and for pasted recipe text
import { askJson, LlmError } from "@/lib/server/llm";
import { ExtractSchema, extractPrompt } from "@/lib/server/prompts";

export async function POST(req: Request) {
  const { text } = (await req.json()) as { text?: string };
  if (!text?.trim()) return Response.json({ error: "no text" }, { status: 400 });
  try {
    const out = await askJson(extractPrompt(text.slice(0, 30000)), ExtractSchema);
    if (out.error || !out.steps.length) return Response.json({ error: "no recipe found on that page", fallback: "paste" }, { status: 422 });
    return Response.json({ recipe: { title: out.title, servings: out.servings, ingredients: out.ingredients, steps: out.steps } });
  } catch (e) {
    return Response.json({ error: e instanceof LlmError ? e.message : "AI call failed, try again" }, { status: 502 });
  }
}
