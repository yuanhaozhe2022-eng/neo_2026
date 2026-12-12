"use client";
// Voice cook mode. The agent never holds the recipe: it calls these client tools, the store changes,
// and the returned sentence is what the agent says. Create each tool in the ElevenLabs agent
// dashboard as a client tool with the same name and parameters, and tick "wait for response".
//
// @elevenlabs/react 1.x: useConversation must be inside <ConversationProvider>, startSession takes { agentId }.
import { ConversationProvider, useConversation, type ClientTools } from "@elevenlabs/react";
import { useEffect, useRef } from "react";
import { setAnnouncer, useCook } from "@/lib/store";

const AGENT_ID = process.env.NEXT_PUBLIC_AGENT_ID;
// Hang up after this much silence to save voice minutes (0 = stay connected). Callouts still play via browser speech.
const IDLE_SECONDS = Number(process.env.NEXT_PUBLIC_VOICE_IDLE_SECONDS ?? 0);

const cook = () => useCook.getState();
const str = (v: unknown) => (v == null ? "" : String(v));

const tools: ClientTools = {
  next_step: () => cook().next(),
  previous_step: () => cook().prev(),
  repeat_step: () => cook().current(),
  step_done: () => cook().stepDone(),
  im_behind: () => cook().behind(),
  get_amount: p => cook().amount(str(p.ingredient)),
  start_timer: p => cook().startTimer(str(p.label), Number(p.minutes)),
  rewrite_recipe: p => cook().rewrite(str(p.problem)),
  undo_change: () => cook().undoChange(),
  set_dinner_time: p => cook().setDinner(str(p.time)),
  find_saved: p => cook().findSaved(str(p.query)),
};

function VoiceButton() {
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const conversation = useConversation({
    clientTools: tools,
    onError: e => console.error("agent error", e),
    onMessage: () => bump(),
    onModeChange: () => bump(),
  });
  const connected = conversation.status === "connected";
  const endRef = useRef(conversation.endSession);
  useEffect(() => { endRef.current = conversation.endSession; });

  function bump() {
    if (!IDLE_SECONDS) return;
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => endRef.current(), IDLE_SECONDS * 1000);
  }

  // app-started callouts ("start the rice now") go through the agent while it's connected
  useEffect(() => {
    if (!connected) return;
    setAnnouncer(text => conversation.sendContextualUpdate(text));
    bump();
    return () => { setAnnouncer(null); if (idle.current) clearTimeout(idle.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  async function start() {
    if (!AGENT_ID) { alert("Set NEXT_PUBLIC_AGENT_ID in .env.local to use voice."); return; }
    try { await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { alert("Microphone blocked. Allow it in the browser settings (and use the https URL on a phone)."); return; }
    if (!cook().cooking) await cook().startCooking();
    conversation.startSession({ agentId: AGENT_ID });
  }

  const label = connected ? (conversation.isSpeaking ? "Talking… tap to stop" : "Listening… tap to stop")
    : conversation.status === "connecting" ? "Connecting…" : "Talk to QuickCook";

  return (
    <button onClick={connected ? () => conversation.endSession() : start}
      className={`w-full rounded-full px-6 py-4 text-lg font-semibold text-white shadow ${connected ? "bg-red-500" : "bg-orange-500"}`}>
      🎙 {label}
    </button>
  );
}

export function CookVoice() {
  return (
    <ConversationProvider>
      <VoiceButton />
    </ConversationProvider>
  );
}
