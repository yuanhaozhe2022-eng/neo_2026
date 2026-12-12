// Server only: the API key never ships to the browser.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type * as z from "zod/v4";

const client = new Anthropic(); // ANTHROPIC_API_KEY from the environment

export const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5";
type Effort = "low" | "medium" | "high";

export class LlmError extends Error {}

/**
 * 1 Claude call that must return JSON matching `schema`. Structured outputs guarantee the JSON shape,
 * so the plan's "retry on broken JSON" is only needed for the rare cut-off or refusal (thrown as LlmError).
 * Server-side fallbacks are on: if the model declines, the API retries on a fallback model in the same call.
 */
export async function askJson<S extends z.ZodType>(prompt: string, schema: S, effort: Effort = "low"): Promise<z.infer<S>> {
  const res = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort, format: betaZodOutputFormat(schema) },
    messages: [{ role: "user", content: prompt }],
  });
  if (res.stop_reason === "refusal") throw new LlmError("the model declined this request");
  if (res.stop_reason === "max_tokens") throw new LlmError("the reply was cut off");
  if (res.parsed_output == null) throw new LlmError("the reply didn't match the expected JSON");
  return res.parsed_output as z.infer<S>;
}

export const llmConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
