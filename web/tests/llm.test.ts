import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/v4";

// a fake Gemini SDK: records each request and replays the queued replies
const geminiCalls: { model: string; contents: { parts: { text?: string; inlineData?: unknown }[] }[]; config: Record<string, unknown> }[] = [];
const geminiReplies: unknown[] = [];
vi.mock("@google/genai", async orig => {
  const real = await orig<typeof import("@google/genai")>();
  class GoogleGenAI {
    models = {
      generateContent: async (req: (typeof geminiCalls)[number]) => {
        geminiCalls.push(req);
        const r = geminiReplies.shift();
        if (r instanceof Error) throw r;
        return r;
      },
    };
  }
  return { ...real, GoogleGenAI };
});

const { aiError, askJson, CAMERA_OFF, cameraHelpEnabled, jsonSchemaOf, parseJson, provider } = await import("../lib/server/llm");
const { AnnotateSchema, ExtractSchema, RewriteSchema } = await import("../lib/server/prompts");
const { ApiError } = await import("@google/genai");

/** The error a call ends with, as the route would report it. Fails the test if the call succeeds. */
const fail = (p: Promise<unknown>) => p.then(() => { throw new Error("expected the AI call to fail"); }, e => aiError(e));

const extract = { title: "Soup", servings: 4, ingredients: ["1 onion"], steps: ["Chop."], error: null };

// a fake Ollama: records each /v1/chat/completions request and replays the queued replies
type OllamaReq = { url: string; body: { model: string; response_format: unknown; messages: { role: string; content: unknown }[] } };
const ollamaCalls: OllamaReq[] = [];
const ollamaReplies: (((req: OllamaReq) => Response) | Error)[] = [];
const ok = (content: string, finish = "stop", promptTokens = 500) => () =>
  Response.json({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: promptTokens } });

beforeEach(() => {
  geminiCalls.length = 0; geminiReplies.length = 0; ollamaCalls.length = 0; ollamaReplies.length = 0;
  for (const k of ["LLM_PROVIDER", "OLLAMA_MODEL", "OLLAMA_VISION_MODEL", "OLLAMA_URL", "GEMINI_MODEL"]) vi.stubEnv(k, "");
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const req = { url, body: JSON.parse(String(init.body)) };
    ollamaCalls.push(req);
    const r = ollamaReplies.shift();
    if (!r) throw new Error("no fake reply queued");
    if (r instanceof Error) throw r;
    return r(req);
  });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("AI provider switch", () => {
  it("defaults to Ollama and switches with LLM_PROVIDER", () => {
    expect(provider()).toBe("ollama");
    vi.stubEnv("LLM_PROVIDER", "Anthropic");
    expect(provider()).toBe("anthropic");
    vi.stubEnv("LLM_PROVIDER", "gemini");
    expect(provider()).toBe("gemini");
    vi.stubEnv("LLM_PROVIDER", "something-else");
    expect(provider()).toBe("ollama");
  });
});

describe("Ollama", () => {
  it("calls the OpenAI-compatible API in JSON mode with the schema, and returns the same JSON", async () => {
    ollamaReplies.push(ok(JSON.stringify(extract)));
    expect(await askJson("PROMPT", ExtractSchema)).toEqual(extract);
    const { url, body } = ollamaCalls[0];
    expect(url).toBe("http://localhost:11434/v1/chat/completions");
    expect(body).toMatchObject({ model: "qwen2.5:7b", response_format: { type: "json_object" } });
    expect(body.messages[0]).toMatchObject({ role: "system" });
    expect(body.messages[0].content).toContain(JSON.stringify(jsonSchemaOf(ExtractSchema)));
    expect(body.messages[1]).toEqual({ role: "user", content: "PROMPT" });
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/^\[ai\] ollama qwen2\.5:7b \d+\.\ds ok$/));
  });

  it("uses OLLAMA_MODEL and OLLAMA_URL when set", async () => {
    vi.stubEnv("OLLAMA_MODEL", "llama3.2:3b"); vi.stubEnv("OLLAMA_URL", "http://10.0.0.5:11434/");
    ollamaReplies.push(ok(JSON.stringify(extract)));
    await askJson("p", ExtractSchema);
    expect(ollamaCalls[0]).toMatchObject({ url: "http://10.0.0.5:11434/v1/chat/completions", body: { model: "llama3.2:3b" } });
  });

  it("retries once with the error in the prompt, then gives a clear 422 instead of a 502", async () => {
    ollamaReplies.push(ok('{"title": "Soup"}'), ok("```json\n" + JSON.stringify(extract) + "\n```"));
    expect(await askJson("p", ExtractSchema)).toEqual(extract);
    const retry = ollamaCalls[1].body.messages[1].content as string;
    expect(retry).toMatch(/^p\n\nYour last reply was rejected: the JSON didn't match the required shape \(ingredients: .*\)/);

    ollamaReplies.push(ok("not json"), ok("still not json"));
    const err = await fail(askJson("p", ExtractSchema));
    expect(err.status).toBe(422);
    expect(err.message).toMatch(/^The AI's answer couldn't be read, even after a retry \(the reply was not valid JSON/);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/^\[ai\] ollama qwen2\.5:7b \d+\.\ds failed: /));
  });

  it("sends photos as base64 image_url to OLLAMA_VISION_MODEL", async () => {
    vi.stubEnv("OLLAMA_VISION_MODEL", "llava:7b");
    expect(cameraHelpEnabled()).toBe(true);
    ollamaReplies.push(ok(JSON.stringify(extract)));
    await askJson("What's in the pan?", ExtractSchema, { images: [{ mimeType: "image/jpeg", data: "AAAA" }] });
    expect(ollamaCalls[0].body.model).toBe("llava:7b");
    expect(ollamaCalls[0].body.messages[1].content).toEqual([
      { type: "text", text: "What's in the pan?" },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } },
    ]);
  });

  it("turns camera help off without a vision model", async () => {
    expect(cameraHelpEnabled()).toBe(false);
    const err = await fail(askJson("p", ExtractSchema, { images: [{ mimeType: "image/jpeg", data: "AAAA" }] }));
    expect(err).toEqual({ message: CAMERA_OFF, status: 503 });
    expect(ollamaCalls).toHaveLength(0);
  });

  it("explains setup problems: not running, model not pulled, timeout, prompt cut by the context window", async () => {
    ollamaReplies.push(new TypeError("fetch failed"));
    expect(await fail(askJson("p", ExtractSchema))).toEqual({ message: expect.stringMatching(/^Ollama isn't running at http:\/\/localhost:11434/), status: 503 });

    ollamaReplies.push(() => Response.json({ error: { message: 'model "qwen2.5:7b" not found, try pulling it first' } }, { status: 404 }));
    expect((await fail(askJson("p", ExtractSchema))).message).toBe('Ollama doesn\'t have the model "qwen2.5:7b". Run: ollama pull qwen2.5:7b');

    ollamaReplies.push(Object.assign(new Error("timed out"), { name: "TimeoutError" }));
    expect(await fail(askJson("p", ExtractSchema))).toEqual({ message: expect.stringMatching(/longer than 60 seconds/), status: 504 });

    ollamaReplies.push(ok(JSON.stringify(extract), "stop", 2050));
    const cut = await fail(askJson("x".repeat(60000), ExtractSchema));
    expect(cut.status).toBe(503);
    expect(cut.message).toMatch(/too long for the local AI's context window .*OLLAMA_CONTEXT_LENGTH=16384/);
  });

  it("treats a reply cut off by the token limit as unusable", async () => {
    ollamaReplies.push(ok('{"title":', "length"), ok('{"title":', "length"));
    expect((await fail(askJson("p", ExtractSchema))).message).toMatch(/cut off/);
  });
});

describe("Gemini (LLM_PROVIDER=gemini)", () => {
  const reply = (text: string, finishReason = "STOP") => ({ text, candidates: [{ finishReason }] });
  beforeEach(() => vi.stubEnv("LLM_PROVIDER", "gemini"));

  it("sends the prompt, the JSON schema and the thinking level", async () => {
    geminiReplies.push(reply(JSON.stringify(extract)));
    expect(await askJson("PROMPT", ExtractSchema, { effort: "medium", images: [{ mimeType: "image/jpeg", data: "AAAA" }] })).toEqual(extract);
    const req = geminiCalls[0];
    expect(req.model).toBe("gemini-3.8-flash");
    expect(req.contents[0].parts).toEqual([{ text: "PROMPT" }, { inlineData: { mimeType: "image/jpeg", data: "AAAA" } }]);
    expect(req.config).toMatchObject({ responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "MEDIUM" }, responseJsonSchema: jsonSchemaOf(ExtractSchema) });
  });

  it("retries with the error, and maps blocked replies and key problems", async () => {
    geminiReplies.push(reply('{"title": "Soup"}'), reply(JSON.stringify(extract)));
    expect(await askJson("p", ExtractSchema)).toEqual(extract);
    expect(geminiCalls[1].contents[0].parts[0].text).toMatch(/Your last reply was rejected/);

    geminiReplies.push(reply("", "SAFETY"));
    expect((await fail(askJson("p", ExtractSchema))).message).toMatch(/declined/);

    vi.stubEnv("GEMINI_API_KEY", "");
    expect(await fail(askJson("p", ExtractSchema))).toEqual({ message: expect.stringMatching(/GEMINI_API_KEY is missing/), status: 503 });
    expect(aiError(new ApiError({ message: "API key not valid. Please pass a valid API key.", status: 400 })).message).toMatch(/Gemini API key was rejected/);
    expect(aiError(new ApiError({ message: "quota", status: 429 })).message).toMatch(/rate limit or free quota/);
  });
});

describe("Anthropic (LLM_PROVIDER=anthropic)", () => {
  it("explains a missing key", async () => {
    vi.stubEnv("LLM_PROVIDER", "anthropic"); vi.stubEnv("ANTHROPIC_API_KEY", ""); vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
    expect(cameraHelpEnabled()).toBe(true);
    expect(aiError(new (await import("@anthropic-ai/sdk")).default.CredentialsError("no key")).message).toMatch(/ANTHROPIC_API_KEY is missing/);
  });
});

describe("JSON handling", () => {
  it("only uses plain JSON Schema keywords; only the number fields are optional", () => {
    const allowed = new Set(["type", "properties", "required", "items", "anyOf", "additionalProperties", "description", "enum", "format", "minimum", "maximum", "minItems", "maxItems", "title"]);
    const seen = new Set<string>();
    const walk = (n: unknown, inProps = false): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { n.forEach(x => walk(x)); return; }
      for (const [k, v] of Object.entries(n)) { if (!inProps) seen.add(k); walk(v, k === "properties" && !inProps); }
    };
    // every object in every schema: required = all fields except the optional numbers
    const optionalNumbers = new Set(["servings", "amount", "minutes"]);
    const objects = (n: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] => {
      if (n && typeof n === "object") {
        const o = n as Record<string, unknown>;
        if (o.type === "object") out.push(o);
        Object.values(o).forEach(v => (Array.isArray(v) ? v.forEach(x => objects(x, out)) : objects(v, out)));
      }
      return out;
    };
    for (const s of [ExtractSchema, AnnotateSchema, RewriteSchema]) {
      const js = jsonSchemaOf(s);
      walk(js);
      for (const o of objects(js)) {
        const props = Object.keys(o.properties as object);
        expect(o.required).toEqual(props.filter(p => !optionalNumbers.has(p)));
      }
    }
    expect(jsonSchemaOf(ExtractSchema).required).toContain("title");
    expect(JSON.stringify(jsonSchemaOf(AnnotateSchema))).toContain('"required":["id","text","active","after"]');
    expect([...seen].filter(k => !allowed.has(k))).toEqual([]);
  });

  it("turns numeric strings into numbers only where the schema wants a number", () => {
    const step = { id: "x-1", text: "Boil 10 minutes", active: false, after: [] };
    const out = parseJson(JSON.stringify({
      ingredients: [{ name: "salt", amount: "1.5", unit: "2", note: null }],
      steps: [{ ...step, minutes: " 10 " }, { ...step, id: "10", minutes: null }, { ...step, id: "x-3" }],
    }), AnnotateSchema);
    expect(out).toEqual({ ok: true, value: {
      ingredients: [{ name: "salt", amount: 1.5, unit: "2", note: null }], // unit is text: stays "2"
      steps: [{ ...step, minutes: 10 }, { ...step, id: "10", minutes: null }, { ...step, id: "x-3" }], // id stays a string
    } });
    expect(parseJson(JSON.stringify({ title: "Soup", servings: "4", ingredients: [], steps: ["Chop."], error: null }), ExtractSchema))
      .toMatchObject({ ok: true, value: { servings: 4 } });
    // required text fields don't loosen
    expect(parseJson(JSON.stringify({ ingredients: [], steps: [{ id: "x-1", minutes: 2, active: true, after: [] }] }), AnnotateSchema).ok).toBe(false);
    expect(parseJson(JSON.stringify({ servings: 2, ingredients: [], steps: [], error: null }), ExtractSchema).ok).toBe(false);
  });

  it("parses fenced JSON and explains what's wrong", () => {
    const S = z.object({ a: z.number() });
    expect(parseJson("```json\n{\"a\":1}\n```", S)).toEqual({ ok: true, value: { a: 1 } });
    expect(parseJson('{"a":"one"}', S)).toEqual({ ok: false, error: expect.stringMatching(/^the JSON didn't match the required shape \(a: /) });
    expect(parseJson("{", S)).toEqual({ ok: false, error: expect.stringMatching(/^the reply was not valid JSON/) });
    expect(parseJson(undefined, S)).toEqual({ ok: false, error: "the reply was empty" });
  });
});
