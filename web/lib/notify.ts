// lib/notify.ts: screen wake lock, local notifications, vibration, and a spoken fallback.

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
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const opts: NotificationOptions = { body, tag: title, icon: "/icon.svg" };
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
