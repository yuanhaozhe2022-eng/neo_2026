// Prompts 1-3 from the plan. Prompts 4-8 (camera, finder, upgrade, tuner, caption) are Should/Stretch.
import * as z from "zod/v4";

const fill = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? "");

// ---- 1. Extract (fallback when a page has no JSON-LD, or the cook pasted the recipe text)
export const extractPrompt = (text: string) => fill(`Below is the text of a recipe web page with ads and stories mixed in.
Return JSON only: {"title": string, "servings": number|null,
"ingredients": string[], "steps": string[]}.
Copy ingredient lines and steps as written. Ignore everything that is not the recipe.
If there is no recipe, return {"error": "no recipe"} (put it in the "error" field and leave the rest empty).
PAGE:
{{text}}`, { text });

export const ExtractSchema = z.object({
  title: z.string(),
  servings: z.number().nullable(),
  ingredients: z.array(z.string()),
  steps: z.array(z.string()),
  error: z.string().nullable(),
});

// ---- 2. Annotate (raw recipe to timed steps)
export const annotatePrompt = (slug: string, raw: string) => fill(`Turn this recipe into timed steps for a cooking scheduler.
Return JSON only: {"ingredients":[{"name","amount","unit","note"}],
"steps":[{"id","text","minutes","active","after"}]}.
Rules:
- id = "{{slug}}-1", "{{slug}}-2", ... in order.
- Split steps that mix hands-on work and waiting. "Simmer 20 minutes, then stir in butter"
  becomes a waiting step (active:false, 20) and a hands-on step (active:true).
- minutes = realistic time for a home cook. Use times stated in the recipe when given.
- active = true if the cook's hands are busy (chopping, stirring, searing), false if
  waiting (boiling, baking, marinating, resting).
- after = ids that must finish first. Usually the previous step, but prep steps that
  don't depend on anything get [].
- Keep each text under 20 words, imperative, with the amounts inline.
- Ingredient name is lowercase without the amount ("soy sauce"); amount is a number (1/2 -> 0.5) or null; unit is short ("tbsp", "cup", "g", "clove") or null; note is extra detail or null.
RECIPE:
{{raw}}`, { slug, raw });

const IngredientSchema = z.object({
  name: z.string(),
  amount: z.number().nullable(),
  unit: z.string().nullable(),
  note: z.string().nullable(),
});
const StepSchema = z.object({
  id: z.string(),
  text: z.string(),
  minutes: z.number(),
  active: z.boolean(),
  after: z.array(z.string()),
});
export const AnnotateSchema = z.object({ ingredients: z.array(IngredientSchema), steps: z.array(StepSchema) });

// ---- 3. Rewrite mid-cook
export const rewritePrompt = (v: { doneIds: string; currentStep: string; problem: string; slug: string; recipeJson: string; allergies: string; swaps: string; feedback: string }) =>
  fill(`The cook is in the middle of this recipe and has a problem.
Done steps: {{doneIds}}. Current step: {{currentStep}}.
Problem: "{{problem}}"
Rewrite ONLY the steps that are not done yet, plus the ingredient list.
Keep ids of unchanged steps. New steps get ids "{{slug}}-r1", "{{slug}}-r2", ...
Return JSON only: {"say": "1 or 2 sentences for the cook about what changed",
"ingredients": [...], "steps": [...same shape as before...]}.
If the problem can't be fixed (burnt beyond saving), say so honestly in "say".
Make the smallest change that fixes the problem. Never use these allergens: {{allergies}}.
If you swap an ingredient, only use a swap from this list, with its amounts:
{{swaps}}
{{feedback}}
RECIPE:
{{recipeJson}}`, v);

export const RewriteSchema = z.object({
  say: z.string(),
  ingredients: z.array(IngredientSchema),
  steps: z.array(StepSchema),
});
