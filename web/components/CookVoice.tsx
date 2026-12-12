"use client";
// Voice cook mode. The agent gets the whole dinner twice over so it can't miss it: as dynamic variables in
// the prompt (lib/voicePrompt.md), and as a contextual update the moment the session connects ("Here is the
// recipe the user is cooking right now..."), sent again in full after every step change, re-plan, rewrite,
// allergy change or hands-free switch. Tools are only for actions; each changes the store and returns the sentence the agent says.
// Create each tool in the ElevenLabs dashboard as a client tool with the same name and parameters, and tick
// "wait for response".
//
// @elevenlabs/react 1.x: useConversation must be inside <ConversationProvider>, startSession takes { agentId }.
import { Mic } from "./Icons";
import { ConversationProvider, useConversation } from "@elevenlabs/react";
import { useEffect, useRef, useState } from "react";
import { setAnnouncer, useCook } from "@/lib/store";
import { tools } from "@/lib/voiceTools";
import { allergiesText, currentStepText, fullContext, modeText, recipeText, scheduleText, voiceKnows, voiceReady, voiceVariables } from "@/lib/voiceContext";

const AGENT_ID = process.env.NEXT_PUBLIC_AGENT_ID;
// Hang up after this much silence to save voice minutes (0 = stay connected). Callouts still play via browser speech.
const IDLE_SECONDS = Number(process.env.NEXT_PUBLIC_VOICE_IDLE_SECONDS ?? 0);

const cook = () => useCook.getState();

/** Dev only: what the agent is getting, to check it really has the recipe. */
function debugRecipe(when: string) {
  if (process.env.NODE_ENV === "production") return;
  const text = recipeText(cook().recipes);
  console.info(`[voice] ${when}: recipe text is ${text.length} characters. Starts: ${text.slice(0, 300)}`);
}

/** What changed for the agent: the step, the plan, the recipe (rewrite, servings) or the allergy list. */
const signature = () => { const s = cook(); return `${currentStepText(s)}\n${scheduleText(s)}\n${recipeText(s.recipes)}\n${allergiesText(s.allergies)}\n${modeText(s)}`; };

function VoiceButton() {
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [problem, setProblem] = useState("");
  const [knows, setKnows] = useState("");
  const sendRef = useRef<(first: boolean) => void>(() => {});
  const conversation = useConversation({
    clientTools: tools,
    onConnect: () => sendRef.current(true),
    onError: e => console.error("agent error", e),
    onMessage: () => bump(),
    onModeChange: () => bump(),
  });
  // the full recipe, schedule, current step and allergies as 1 contextual update
  useEffect(() => {
    sendRef.current = first => {
      const s = cook();
      conversation.sendContextualUpdate(`${first ? "" : "[step update] "}${fullContext(s)}`);
      setKnows(voiceKnows(s));
      debugRecipe(first ? "connected, context sent" : "context update sent");
    };
  });
  const connected = conversation.status === "connected";
  const endRef = useRef(conversation.endSession);
  useEffect(() => { endRef.current = conversation.endSession; });

  function bump() {
    if (!IDLE_SECONDS) return;
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => endRef.current(), IDLE_SECONDS * 1000);
  }

  // While connected: app-started callouts ("start the rice now") are spoken by the agent, and every change to
  // the step, plan or recipe reaches it as a contextual update, so it never answers from a stale plan.
  useEffect(() => {
    if (!connected) return;
    setAnnouncer(text => conversation.sendUserMessage(`[step update] ${text}`));
    let lastSent = signature();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useCook.subscribe(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { // a re-plan sets state a few times in a row: send once it settles
        const sig = signature();
        if (sig === lastSent) return;
        sendRef.current(false);
        lastSent = sig;
      }, 300);
    });
    bump();
    return () => { unsubscribe(); if (timer) clearTimeout(timer); setAnnouncer(null); if (idle.current) clearTimeout(idle.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  async function start() {
    setProblem("");
    if (!AGENT_ID) { setProblem("Voice isn't set up: NEXT_PUBLIC_AGENT_ID is missing. Add your ElevenLabs agent id to web/.env.local and rebuild the app. The buttons below still work."); return; }
    try { await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { setProblem("The microphone is blocked. Allow it in your browser settings, and on a phone use the https link."); return; }
    if (!voiceReady(cook())) { setProblem("Load a recipe first"); return; }
    if (!cook().cooking) await cook().startCooking();
    debugRecipe("starting session");
    try { await conversation.startSession({ agentId: AGENT_ID, dynamicVariables: voiceVariables(cook()) }); }
    catch (e) { setProblem(`Couldn't connect to the voice agent (${(e as Error).message}). Check NEXT_PUBLIC_AGENT_ID and that the agent is public.`); }
  }

  const label = connected ? (conversation.isSpeaking ? "Talking… tap to stop" : "Listening… tap to stop")
    : conversation.status === "connecting" ? "Connecting…" : "Talk to Quick Cut";

  return (
    <div>
    <button onClick={connected ? () => conversation.endSession() : start}
      className={`w-full rounded-full px-6 py-4 text-lg font-semibold shadow ${connected ? "bg-red-500 text-white" : "btn-secondary"}`}>
      <span className="inline-flex items-center gap-2"><Mic className="h-6 w-6" />{label}</span>
    </button>
    {connected && knows && <p className="mt-1 text-center text-xs text-stone-500">Voice knows: {knows}</p>}
    {problem && <p role="alert" className="mt-2 text-sm text-red-700">{problem}</p>}
    </div>
  );
}

export function CookVoice() {
  return (
    <ConversationProvider>
      <VoiceButton />
    </ConversationProvider>
  );
}
