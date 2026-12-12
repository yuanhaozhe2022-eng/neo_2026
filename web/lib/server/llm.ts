// Server only: nothing here ships to the browser (none of these variables are NEXT_PUBLIC_).
//
// Every AI feature calls askJson(), which returns JSON matching a zod schema. LLM_PROVIDER picks who answers:
//   ollama    (default) a local model through Ollama's OpenAI-compatible API, no key
//   anthropic Claude (@anthropic-ai/sdk), needs ANTHROPIC_API_KEY
//   gemini    Google Gemini (@google/genai), needs GEMINI_API_KEY
// The routes, prompts, schemas and guardrails are the same for all of them; the code does the math.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { ApiError as GeminiApiError, FinishReason, GoogleGenAI, ThinkingLevel, type Part } from "@google/genai";
import * as z from "zod/v4";

export type Provider = "ollama" | "anthropic" | "gemini";
export type Effort = "low" | "medium" | "high";
/** A photo for camera help: base64 bytes (no data: prefix) and its type, e.g. "image/jpeg". */
export type ImageInput = { mimeType: string; data: string };
type Options = { effort?: Effort; images?: ImageInput[] };

const env = (k: string) => process.env[k]?.trim() || "";
export function provider(): Provider {
  const p = env("LLM_PROVIDER").toLowerCase();
  return p === "anthropic" || p === "gemini" ? p : "ollama";
}
export const OLLAMA_URL = () => (env("OLLAMA_URL") || "http://localhost:11434").replace(/\/$/, "");
export const OLLAMA_MODEL = () => env("OLLAMA_MODEL") || "qwen2.5:7b";
export const OLLAMA_VISION_MODEL = () => env("OLLAMA_VISION_MODEL");
export const ANTHROPIC_MODEL = () => env("ANTHROPIC_MODEL") || "claude-opus-5-5";
export const GEMINI_MODEL = () => env("GEMINI_MODEL") || "gemini-3.8-flash";
export const TIMEOUT_MS = 60_000; // local models are slower

export const CAMERA_OFF = "Camera help is off in this demo";
/** Whether photos can be sent to the AI. Ollama needs OLLAMA_VISION_MODEL; the hosted providers read images. */
export const cameraHelpEnabled = () => provider() !== "ollama" || Boolean(OLLAMA_VISION_MODEL());

/** The model a call will use (the vision model when there are photos). */
export function modelFor(images = false): string {
  const p = provider();
  if (p === "anthropic") return ANTHROPIC_MODEL();
  if (p === "gemini") return GEMINI_MODEL();
  return images ? OLLAMA_VISION_MODEL() : OLLAMA_MODEL();
}

/** The AI's answer couldn't be used (refused, cut off, or not the JSON we asked for). Shown to the cook. */
export class LlmError extends Error {}
class SetupError extends Error {} // missing key, Ollama not running, model not pulled, camera off: says how to fix it

/** 1 AI call that must return JSON matching `schema`. Logs provider, model, duration and errors to the server console. */
export async function askJson<S extends z.ZodType>(prompt: string, schema: S, effortOrOptions: Effort | Options = "low"): Promise<z.infer<S>> {
  const opts = typeof effortOrOptions === "string" ? { effort: effortOrOptions } : effortOrOptions;
  const p = provider();
  const model = modelFor(!!opts.images?.length);
  const t0 = Date.now();
  const secs = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  try {
    const out = p === "ollama" ? await askOllama(prompt, schema, opts)
      : p === "gemini" ? await askGemini(prompt, schema, opts)
      : await askAnthropic(prompt, schema, opts);
    console.info(`[ai] ${p} ${model} ${secs()} ok`);
    return out;
  } catch (e) {
    console.error(`[ai] ${p} ${model || "(no model)"} ${secs()} failed: ${(e as Error).message}`);
    throw e;
  }
}

// ---------------------------------------------------------------- shared JSON handling

/** The zod schema as plain JSON Schema (for the prompt and for Gemini's responseJsonSchema). */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const json = { ...(z.toJSONSchema(schema) as Record<string, unknown>) };
  delete json.$schema;
  return json;
}
export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Parse a model reply (tolerating ```json fences) and check it against the schema. */
export function parseJson<S extends z.ZodType>(raw: string | undefined | null, schema: S): Parsed<z.infer<S>> {
  if (!raw?.trim()) return { ok: false, error: "the reply was empty" };
  let data: unknown;
  try { data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")); }
  catch (e) { return { ok: false, error: `the reply was not valid JSON (${(e as Error).message})` }; }
  const r = schema.safeParse(coerceNumbers(data, jsonSchemaOf(schema)));
  if (r.success) return { ok: true, value: r.data as z.infer<S> };
  const issues = r.error.issues.slice(0, 8).map(i => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
  return { ok: false, error: `the JSON didn't match the required shape (${issues})` };
}

const NUMERIC = /^\s*-?\d+(?:\.\d+)?\s*$/;

/**
 * Turn numeric strings ("10") into numbers wherever the schema expects a number. Small models do this a lot.
 * Walks the reply alongside the JSON Schema, so a string field like "unit": "2" stays a string.
 */
export function coerceNumbers(data: unknown, js: unknown): unknown {
  if (!js || typeof js !== "object") return data;
  const s = js as { type?: string | string[]; anyOf?: unknown[]; properties?: Record<string, unknown>; items?: unknown };
  const types = [s.type, ...(s.anyOf ?? []).map(a => (a as { type?: string }).type)].flat();
  if (typeof data === "string" && NUMERIC.test(data) && (types.includes("number") || types.includes("integer"))) return Number(data);
  const branches = [s, ...((s.anyOf ?? []) as typeof s[])];
  if (Array.isArray(data)) {
    const items = branches.find(b => b.items)?.items;
    return items ? data.map(d => coerceNumbers(d, items)) : data;
  }
  if (data && typeof data === "object") {
    const props = branches.find(b => b.properties)?.properties;
    if (!props) return data;
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, k in props ? coerceNumbers(v, props[k]) : v]));
  }
  return data;
}

/** Ask, check, and if the reply is unusable ask once more with the problem added to the prompt. */
async function withRetry<S extends z.ZodType>(prompt: string, schema: S, ask: (prompt: string) => Promise<string | undefined | null>): Promise<z.infer<S>> {
  let p = prompt;
  let last = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const parsed = parseJson(await ask(p), schema);
    if (parsed.ok) return parsed.value;
    last = parsed.error;
    p = `${prompt}\n\nYour last reply was rejected: ${parsed.error}. Reply again with JSON only, in exactly the required shape.`;
  }
  throw new LlmError(`the AI's answer couldn't be read, even after a retry (${last})`);
}

// ---------------------------------------------------------------- Ollama (OpenAI-compatible API, no key)

type ChatContent = string | ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[];

async function askOllama<S extends z.ZodType>(prompt: string, schema: S, { images = [] }: Options): Promise<z.infer<S>> {
  const model = modelFor(images.length > 0);
  if (!model) throw new SetupError(CAMERA_OFF);
  // small local models follow the shape much better when they see it
  const system = `Reply with one JSON object only, no other text. It must match this JSON Schema:\n${JSON.stringify(jsonSchemaOf(schema))}`;
  return withRetry(prompt, schema, async p => {
    const content: ChatContent = images.length
      ? [{ type: "text", text: p }, ...images.map(i => ({ type: "image_url" as const, image_url: { url: `data:${i.mimeType};base64,${i.data}` } }))]
      : p;
    const body = { model, temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content }] };
    let res: Response;
    try {
      res = await fetch(`${OLLAMA_URL()}/v1/chat/completions`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      const name = (e as Error).name;
      if (name === "TimeoutError" || name === "AbortError") throw new TimeoutError();
      throw new SetupError(`Ollama isn't running at ${OLLAMA_URL()}. Start it (ollama serve) and try again.`);
    }
    const data = await res.json().catch(() => ({})) as {
      error?: { message?: string } | string;
      choices?: { message?: { content?: string }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number };
    };
    if (!res.ok) {
      const msg = typeof data.error === "string" ? data.error : data.error?.message ?? `HTTP ${res.status}`;
      if (res.status === 404 || /not found|pull/i.test(msg)) throw new SetupError(`Ollama doesn't have the model "${model}". Run: ollama pull ${model}`);
      throw new LlmError(`the local AI failed (${msg})`);
    }
    // Ollama silently drops the start of a prompt that's longer than its context window (4096 tokens by
    // default), which is where the instructions are. English is about 4 characters a token, so far fewer
    // tokens than characters/8 means it was cut.
    const sentChars = system.length + p.length;
    const used = data.usage?.prompt_tokens ?? 0;
    if (used && used < sentChars / 8) {
      throw new SetupError(`This recipe is too long for the local AI's context window (Ollama read ${used} tokens of about ${Math.round(sentChars / 4)}). `
        + "Raise it by starting Ollama with OLLAMA_CONTEXT_LENGTH=16384, or paste a shorter recipe.");
    }
    const choice = data.choices?.[0];
    if (choice?.finish_reason === "length") throw new LlmError("the reply was cut off");
    return choice?.message?.content;
  });
}

class TimeoutError extends Error {
  constructor() { super(`the AI took longer than ${TIMEOUT_MS / 1000} seconds`); }
}

// ---------------------------------------------------------------- Anthropic (LLM_PROVIDER=anthropic)

let anthropic: Anthropic | null = null;
const getAnthropic = () => (anthropic ??= new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 0 })); // reads ANTHROPIC_API_KEY

type AnthropicImageType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

/**
 * Structured outputs guarantee the JSON shape, so "retry on broken JSON" is only needed for the rare
 * cut-off or refusal. Server-side fallbacks are on: if the model declines, the API retries on a fallback model.
 */
async function askAnthropic<S extends z.ZodType>(prompt: string, schema: S, { effort = "low", images = [] }: Options): Promise<z.infer<S>> {
  const res = await getAnthropic().beta.messages.parse({
    model: ANTHROPIC_MODEL(),
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort, format: betaZodOutputFormat(schema) },
    messages: [{
      role: "user",
      content: images.length
        ? [...images.map(i => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mimeType as AnthropicImageType, data: i.data } })),
          { type: "text" as const, text: prompt }]
        : prompt,
    }],
  });
  if (res.stop_reason === "refusal") throw new LlmError("the model declined this request");
  if (res.stop_reason === "max_tokens") throw new LlmError("the reply was cut off");
  if (res.parsed_output == null) throw new LlmError("the reply didn't match the expected JSON");
  return res.parsed_output as z.infer<S>;
}

// ---------------------------------------------------------------- Gemini (LLM_PROVIDER=gemini)

let gemini: GoogleGenAI | null = null;
const getGemini = () => {
  const apiKey = env("GEMINI_API_KEY");
  if (!apiKey) throw new SetupError(noKeyMessage());
  return (gemini ??= new GoogleGenAI({ apiKey, httpOptions: { timeout: TIMEOUT_MS } }));
};

const THINKING: Record<Effort, ThinkingLevel> = { low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH };
const DECLINED = new Set<string>([FinishReason.SAFETY, FinishReason.PROHIBITED_CONTENT, FinishReason.BLOCKLIST, FinishReason.SPII, FinishReason.RECITATION]);

async function askGemini<S extends z.ZodType>(prompt: string, schema: S, { effort = "low", images = [] }: Options): Promise<z.infer<S>> {
  const ai = getGemini();
  return withRetry(prompt, schema, async p => {
    const parts: Part[] = [{ text: p }, ...images.map(i => ({ inlineData: { mimeType: i.mimeType, data: i.data } }))];
    const res = await ai.models.generateContent({
      model: GEMINI_MODEL(),
      contents: [{ role: "user", parts }],
      config: {
        responseMimeType: "application/json",
        responseJsonSchema: jsonSchemaOf(schema),
        thinkingConfig: { thinkingLevel: THINKING[effort] },
        maxOutputTokens: 16000,
      },
    });
    if (res.promptFeedback?.blockReason) throw new LlmError("the model declined this request");
    const finish = res.candidates?.[0]?.finishReason;
    if (finish && DECLINED.has(finish)) throw new LlmError("the model declined this request");
    if (finish === FinishReason.MAX_TOKENS) throw new LlmError("the reply was cut off");
    return res.text;
  });
}

// ---------------------------------------------------------------- setup and errors

const KEY_VAR = () => (provider() === "gemini" ? "GEMINI_API_KEY" : "ANTHROPIC_API_KEY");

export const llmConfigured = () => {
  const p = provider();
  if (p === "ollama") return true; // no key; a stopped Ollama is reported when a call fails
  if (p === "gemini") return Boolean(env("GEMINI_API_KEY"));
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
};

export const noKeyMessage = () => `The AI isn't set up: ${KEY_VAR()} is missing. Add it to web/.env.local and restart the app.`;

/**
 * A failed AI call as a sentence the cook can act on, plus the HTTP status to send.
 * Unusable answers are 422 (the request was fine, the answer wasn't), setup problems 503, timeouts 504.
 */
export function aiError(e: unknown): { message: string; status: number } {
  if (e instanceof SetupError) return { message: e.message, status: 503 };
  if (e instanceof TimeoutError) return { message: `The AI took longer than ${TIMEOUT_MS / 1000} seconds. Try again; the first call after starting is the slowest.`, status: 504 };
  if (e instanceof LlmError) return { message: cap(e.message), status: 422 };
  const name = provider() === "gemini" ? "Gemini" : "Anthropic";
  const rejected = { message: `The ${name} API key was rejected. Check ${KEY_VAR()} in web/.env.local and restart the app.`, status: 503 };
  const busy = { message: "The AI is busy. Try again in a minute.", status: 503 };
  const offline = { message: "Couldn't reach the AI. Check the laptop's internet connection.", status: 502 };

  if (e instanceof GeminiApiError) {
    if (e.status === 400 && /api[_ ]?key/i.test(e.message)) return rejected;
    if (e.status === 401 || e.status === 403) return rejected;
    if (e.status === 404) return { message: `Gemini doesn't know the model "${GEMINI_MODEL()}". Check GEMINI_MODEL in web/.env.local.`, status: 503 };
    if (e.status === 429) return { message: "The Gemini key hit its rate limit or free quota. Wait a minute, or check the quota in Google AI Studio.", status: 503 };
    if (e.status >= 500) return busy;
    return { message: "AI call failed, try again", status: 502 };
  }
  if (e instanceof Anthropic.APIConnectionTimeoutError) return { message: `The AI took longer than ${TIMEOUT_MS / 1000} seconds. Try again.`, status: 504 };
  if (e instanceof Anthropic.CredentialsError || (!llmConfigured() && e instanceof Anthropic.AnthropicError)) return { message: noKeyMessage(), status: 503 };
  if (e instanceof Anthropic.AuthenticationError) return rejected;
  if (e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.PaymentRequiredError) return { message: "The Anthropic account can't use this model right now (check billing or credits in the Claude Console).", status: 503 };
  if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.OverloadedError) return busy;
  if (e instanceof Anthropic.APIConnectionError) return offline;
  if (e instanceof TypeError && /fetch/i.test(e.message)) return offline;
  return { message: "AI call failed, try again", status: 502 };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
