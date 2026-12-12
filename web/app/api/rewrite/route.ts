// app/api/rewrite/route.ts: prompt 3 + guardrails. Retries once with the problem list, then refuses.
import { checkChange, mentionedIngredients } from "@/lib/guardrails";
import { sanitizeSteps } from "@/lib/schedule";
import { fillMinutes } from "@/lib/stepTimes";
import { aiError, askJson } from "@/lib/server/llm";
import { RewriteSchema, rewritePrompt } from "@/lib/server/prompts";
import { substitutionText } from "@/lib/substitutions";
import type { Recipe } from "@/lib/types";

type Body = { recipe: Recipe; doneIds: string[]; currentStepId?: string; problem: string; allergies: string[] };

export async function POST(req: Request) {
  const { recipe, doneIds = [], currentStepId, problem, allergies = [] } = (await req.json()) as Body;
  if (!recipe || !problem?.trim()) return Response.json({ error: "missing recipe or problem" }, { status: 400 });

  const done = new Set(doneIds);
  const doneSteps = recipe.steps.filter(s => done.has(s.id));
  const current = recipe.steps.find(s => s.id === currentStepId);
  const allowed = mentionedIngredients(recipe, problem);
  let feedback = "";
  let problems: string[] = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    let out;
    try {
      out = await askJson(rewritePrompt({
        doneIds: doneSteps.map(s => s.id).join(", ") || "none",
        currentStep: current ? `${current.id}: ${current.text}` : "not started",
        problem, slug: recipe.slug, recipeJson: JSON.stringify(recipe),
        allergies: allergies.join(", ") || "none", swaps: substitutionText(), feedback,
      }), RewriteSchema);
    } catch (e) {
      const { message, status } = aiError(e);
      return Response.json({ ok: false, say: `Sorry, I can't change the recipe. ${message}` }, { status });
    }
    // done steps can't change, whatever the model sent back
    const newSteps = fillMinutes(out.steps.filter(s => !done.has(s.id)).map(s => ({ ...s, dish: recipe.slug })));
    const after: Recipe = {
      ...recipe,
      ingredients: out.ingredients.map(i => ({ name: i.name, amount: i.amount ?? null, unit: i.unit, ...(i.note ? { note: i.note } : {}) })),
      steps: [...doneSteps, ...sanitizeSteps([...doneSteps, ...newSteps], recipe.slug).slice(doneSteps.length)],
    };
    problems = checkChange(recipe, after, allergies, allowed);
    if (!problems.length) return Response.json({ ok: true, say: out.say, recipe: after });
    feedback = `Your last answer failed these safety checks, fix them: ${problems.join("; ")}.`;
  }
  return Response.json({ ok: false, say: "I couldn't change this safely, so I kept the original recipe.", problems });
}
