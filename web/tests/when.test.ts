// The "When?" step: Start now / Start at / Ready by, the waiting pings, and the automatic start.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: () => null, length: 0,
};
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true });

const { useCook, setAnnouncer } = await import("../lib/store");
const { notificationPlan, notificationId } = await import("../lib/nativeNotify");
const { schedule, clockTime } = await import("../lib/schedule");
const { defaultReadyBy, getOut, plannedStart, planWhen, startPings, totalMinutes } = await import("../lib/when");
const rice = (await import("../lib/demo/rice.json")).default;
const chicken = (await import("../lib/demo/chicken.json")).default;
const broccoli = (await import("../lib/demo/broccoli.json")).default;
type R = Parameters<ReturnType<typeof useCook.getState>["addRecipe"]>[0];

const cook = () => useCook.getState();
const at = (hm: string) => new Date(`2026-12-12T${hm}:00`);
const hm = (d: Date | null) => d && `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const steps = () => cook().recipes.flatMap(r => r.steps);

beforeEach(() => {
  mem.clear();
  cook().reset();
  setAnnouncer(null);
  vi.useFakeTimers();
  vi.setSystemTime(at("18:00"));
  for (const r of [rice, chicken, broccoli]) cook().addRecipe(r as R);
});

describe("cook time and the default", () => {
  it("is the scheduler's own plan length", () => {
    const plan = schedule(steps());
    expect(totalMinutes(steps())).toBe(-Math.min(...plan.map(s => s.start)));
    expect(totalMinutes(steps())).toBe(34);
  });

  it("defaults Ready by to the next round half hour that leaves the whole cook time", () => {
    expect(hm(defaultReadyBy(at("18:00"), 34))).toBe("19:00");  // 18:34 -> 19:00
    expect(hm(defaultReadyBy(at("18:10"), 20))).toBe("18:30");  // exactly 18:30 is enough
    expect(hm(defaultReadyBy(at("18:11"), 20))).toBe("19:00");
  });
});

describe("Ready by", () => {
  it("works backwards: every dish finishes at the time, and the start matches the scheduler", async () => {
    expect(hm(planWhen("by", at("19:00"), 34, at("18:00")).startAt)).toBe("18:26");
    const said = await cook().scheduleStart("by", at("19:00"));
    expect(said).toMatch(/Cooking starts at 6:26 PM, and dinner is ready at 7:00 PM. First: Rinse/);
    const s = cook();
    expect(s.dinnerAt).toBe("2026-12-12T19:00:00" + s.dinnerAt.slice(19)); // local ISO with offset
    expect(hm(plannedStart(s))).toBe("18:26");
    // the same as scheduling the dishes from scratch for 7:00
    const fresh = schedule(steps());
    expect(hm(clockTime(at("19:00"), Math.min(...fresh.map(t => t.start))))).toBe("18:26");
    expect(Math.max(...s.timeline.map(t => t.end))).toBe(0); // the last step ends at dinner
    expect(s.cooking).toBe(false);
    expect(s.when).toMatchObject({ mode: "by" });
  });
});

describe("Start at", () => {
  it("starts at the time and dinner follows the cook time", async () => {
    await cook().scheduleStart("at", at("18:30"));
    expect(hm(plannedStart(cook()))).toBe("18:30");
    expect(hm(new Date(cook().dinnerAt))).toBe("19:04");
  });

  it("keeps the start when a dish is removed, and dinner moves instead", async () => {
    await cook().scheduleStart("at", at("18:30"));
    cook().removeRecipe("rice");
    await vi.waitFor(() => expect(hm(new Date(cook().dinnerAt))).not.toBe("19:04"));
    expect(hm(plannedStart(cook()))).toBe("18:30");
  });
});

describe("Start now", () => {
  it("starts cooking right away, ready after the cook time", async () => {
    await cook().scheduleStart("by", at("19:30"));
    await cook().startNow();
    expect(cook().cooking).toBe(true);
    expect(cook().when).toBeNull();
    expect(hm(new Date(cook().dinnerAt))).toBe("18:34");
    expect(hm(plannedStart(cook()))).toBe("18:00");
    expect(cook().current()).toMatch(/Rinse 1.5 cups rice/);
  });
});

describe("a time that's past or too soon", () => {
  it("is refused with the earliest dinner, and nothing is scheduled", async () => {
    expect(planWhen("by", at("18:20"), 34, at("18:00"))).toMatchObject({ tooSoon: true });
    expect(hm(planWhen("by", at("18:20"), 34, at("18:00")).earliestReady)).toBe("18:34");
    expect(planWhen("at", at("17:30"), 34, at("18:00")).tooSoon).toBe(true);
    expect(planWhen("at", at("17:59:30".slice(0, 5)), 34, at("18:00")).tooSoon).toBe(false); // within the minute: fine
    expect(planWhen("by", at("18:34"), 34, at("18:00")).tooSoon).toBe(false);

    expect(await cook().scheduleStart("by", at("18:20"))).toMatch(/too soon.*34 minutes.*6:34 PM/);
    expect(await cook().scheduleStart("at", at("17:00"))).toMatch(/too soon/);
    expect(cook().when).toBeNull();
    expect(cook().cooking).toBe(false);
  });
});

describe("waiting, pings and the automatic start", () => {
  it("says what to get out", () => {
    const g = getOut(cook().recipes, schedule(steps()));
    expect(g.ingredients).toEqual(["rice"]);
    expect(g.tools).toEqual(expect.arrayContaining(["pot", "measuring cup"]));
  });

  it("schedules 2 pings, and changing the time reschedules both", async () => {
    await cook().scheduleStart("by", at("19:00"));
    const before = startPings(cook());
    expect(before.map(p => [p.kind, hm(p.at)])).toEqual([["soon", "18:21"], ["go", "18:26"]]);
    expect(before[0].title).toBe("Cooking starts in 5 min: get out the rice and a pot");
    expect(before[1].title).toBe("Time to start: rinse 1.5 cups rice until the water runs clear");

    // the native app gets both, and the first step's own "Start now" is replaced by the start ping
    const native = notificationPlan(cook(), new Date());
    expect(native.slice(0, 2).map(n => [n.title, hm(n.at)])).toEqual([[before[0].title, "18:21"], [before[1].title, "18:26"]]);
    expect(native.filter(n => hm(n.at) === "18:26")).toHaveLength(1);

    await cook().scheduleStart("by", at("19:30"));
    const after = notificationPlan(cook(), new Date());
    expect(after.slice(0, 2).map(n => hm(n.at))).toEqual(["18:51", "18:56"]);
    const ids = new Set(after.map(n => n.id));
    for (const p of before) expect(ids.has(notificationId(p.key))).toBe(false); // the old pings are gone

    cook().reset(); // dinner cancelled: nothing left to fire
    expect(notificationPlan(cook(), new Date())).toEqual([]);
  });

  it("pings 5 minutes before, then starts cooking by itself at the start time", async () => {
    const voice: string[] = [];
    setAnnouncer(t => voice.push(t));
    await cook().scheduleStart("by", at("19:00"));

    vi.setSystemTime(at("18:20"));
    cook().tick();
    expect(voice).toEqual([]);

    vi.setSystemTime(at("18:21"));
    cook().tick();
    cook().tick(); // once only
    expect(voice).toEqual(["Tell the cook now: Cooking starts in 5 min: get out the rice and a pot"]);
    expect(cook().cooking).toBe(false);

    vi.setSystemTime(at("18:26"));
    cook().tick();
    await vi.waitFor(() => expect(cook().cooking).toBe(true));
    expect(voice[1]).toMatch(/Time to start: rinse/);
    expect(cook().when).toBeNull();
    expect(hm(new Date(cook().dinnerAt))).toBe("19:00"); // on time, so dinner didn't move
    expect(cook().current()).toMatch(/Rinse 1.5 cups rice/);
    cook().tick(); // the first step isn't announced a second time
    expect(voice).toHaveLength(2);
  });

  it("starts straight away if the app was closed through the start, without the 5-minute ping", async () => {
    const voice: string[] = [];
    setAnnouncer(t => voice.push(t));
    await cook().scheduleStart("by", at("19:00"));
    vi.setSystemTime(at("18:40"));
    cook().tick();
    await vi.waitFor(() => expect(cook().cooking).toBe(true));
    expect(voice).toHaveLength(1);
    expect(voice[0]).toMatch(/Time to start/);
  });

  it("is saved with the dinner, so a reload keeps waiting", async () => {
    await cook().scheduleStart("by", at("19:00"));
    const saved = JSON.parse(mem.get("cook.session.v1")!).state;
    expect(saved.when).toMatchObject({ mode: "by" });
    expect(saved.dinnerAt).toBe(cook().dinnerAt);
    const copy = mem.get("cook.session.v1")!;
    useCook.setState({ when: null, timeline: [] }); // a fresh page...
    mem.set("cook.session.v1", copy);                // ...that still has the saved dinner
    await useCook.persist.rehydrate();
    expect(hm(plannedStart(cook()))).toBe("18:26");
    expect(cook().when).toMatchObject({ mode: "by" });
  });
});
