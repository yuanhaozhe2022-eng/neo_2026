// lib/notify.ts: screen wake lock, local notifications, vibration, and a spoken fallback.
import { isNative } from "./nativeNotify";

let lock: WakeLockSentinel | null = null;
let wanted = false;

async function acquire() {
  if (!wanted || !("wakeLock" in navigator) || document.visibilityState !== "visible") return;
  try { lock = await navigator.wakeLock.request("screen"); } catch { /* low battery or not allowed: keep going */ }
}

/** Keep the phone from locking while cooking. The lock drops when the tab hides, so re-take it on return. */
export async function keepAwake() {
  wanted = true;
  await acquire();
  document.addEventListener("visibilitychange", acquire);
}

export async function releaseAwake() {
  wanted = false;
  document.removeEventListener("visibilitychange", acquire);
  await lock?.release().catch(() => {});
  lock = null;
}

export const wakeLockSupported = () => typeof navigator !== "undefined" && "wakeLock" in navigator;

export async function askNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  return Notification.requestPermission();
}

/** Show a notification + vibrate. Android Chrome only allows notifications from the service worker. */
export async function notify(title: string, body = "") {
  navigator.vibrate?.([200, 100, 200]);
  if (isNative()) return; // the native app scheduled this with the OS already (lib/nativeNotify.ts)
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const opts: NotificationOptions = { body, tag: title, icon: "/icon-192.png" };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) { await reg.showNotification(title, opts); return; }
  } catch { /* fall through */ }
  try { new Notification(title, opts); } catch { /* not allowed outside a service worker */ }
}

/** Plan B for callouts when the voice agent isn't connected: the browser's own text-to-speech. */
export function speak(text: string) {
  if (typeof speechSynthesis === "undefined") return;
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

export function registerServiceWorker() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}

// ---- beeps (Web Audio). Browsers only play sound after a tap, so unlockAudio() runs on the tap that
// schedules the dinner; the beeps later reuse that same audio context.
let audio: AudioContext | null = null;
let playing: OscillatorNode[] = [];

function context(): AudioContext | null {
  if (typeof window === "undefined" || typeof AudioContext === "undefined") return null;
  try { audio ??= new AudioContext(); } catch { return null; }
  return audio;
}

export function unlockAudio() { void context()?.resume().catch(() => {}); }

/** Short kitchen-timer beeps. Silent if the browser never got a tap (the notification still shows). */
export function beep(times = 3) {
  const ctx = context();
  if (!ctx) return;
  void ctx.resume().catch(() => {});
  const t0 = ctx.currentTime + 0.05;
  for (let i = 0; i < times; i++) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    const t = t0 + i * 0.35;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.22);
    playing.push(osc);
    osc.onended = () => { playing = playing.filter(o => o !== osc); };
  }
}

/** Stop any beeps still playing (the countertop button in hands-free mode). */
export function silence() {
  for (const o of playing) { try { o.stop(); } catch { /* already stopped */ } }
  playing = [];
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}
