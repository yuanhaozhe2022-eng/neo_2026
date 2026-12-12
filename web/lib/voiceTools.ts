// lib/voiceTools.ts: the voice agent's client tools. Actions only; the agent answers questions from the
// recipe and schedule text it already has (lib/voiceContext.ts). Same names and parameters as the client
// tools in the ElevenLabs dashboard (lib/voicePrompt.md). Each returns the sentence the agent says.
import { useCook } from "./store";

const cook = () => useCook.getState();
const str = (v: unknown) => (v == null ? "" : String(v));

type Params = Record<string, unknown>;

export const tools: Record<string, (p: Params) => string | Promise<string>> = {
  next_step: () => cook().next(),
  previous_step: () => cook().prev(),
  repeat_step: () => cook().current(),
  replan: p => { if (str(p.reason)) console.info(`[voice] replan: ${str(p.reason)}`); return cook().behind(); },
  rewrite_step: p => cook().rewrite(str(p.problem)),
  set_hands_free: p => cook().setHandsFree(p.on === true || /^(true|on|yes)$/i.test(str(p.on))),
  resume: () => cook().resume(),
};
