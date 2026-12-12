// Hands-free: on moves to each step when its time comes, off announces and waits for Done.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: () => null, length: 0,
};
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true });

const { useCook, setAnnouncer, hydrateAllergies } = await import("../lib/store");
const { tools } = await import("../lib/voiceTools");
const { fullContext } = await import("../lib/voiceContext");
const rice = (await import("../lib/demo/rice.json")).default;
type R = Parameters<ReturnType<typeof useCook.getState>["addRecipe"]>[0];
const cook = () => useCook.getState();
const T0 = new Date("2026-12-12T18:00:00").getTime();
const at = (min: number) => vi.setSystemTime(new Date(T0 + min * 60_000));
const cur = () => cook().timeline[cook().currentIndex]?.id;
/** Let an automatic step (async: it re-plans) finish before the next tick, like the 1-second interval does. */
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

let spoken: string[] = [];
beforeEach(async () => {
  mem.clear();
  cook().reset();
  cook().setHandsFree(true);
  spoken = [];
  setAnnouncer(t => spoken.push(t));
  vi.useFakeTimers();
  at(0);
  cook().addRecipe(rice as R);       // rinse 3 min (hands-on), simmer 18, rest 10 (waiting)
  await cook().setDinner("asap");
  await cook().startCooking();       // rinse starts at 18:00
  cook().tick();                     // the page ticks every second: the rinse is announced at 18:00
  spoken = [];
});

describe("the switch", () => {
  it("is on by default and survives a reload and clearing the dinner", () => {
    mem.clear();
    useCook.setState({ handsFree: false });
    hydrateAllergies();
    expect(cook().handsFree).toBe(true); // nothing saved yet: on
    cook().setHandsFree(false);
    useCook.setState({ handsFree: true }); // a fresh page
    hydrateAllergies();
    expect(cook().handsFree).toBe(false);
    cook().reset();
    expect(cook().handsFree).toBe(false);
  });

  it("flips by voice, and the agent is told the mode", async () => {
    expect(await tools.set_hands_free({ on: false })).toMatch(/Hands-free is off/);
    expect(cook().handsFree).toBe(false);
    expect(fullContext(cook())).toContain("Hands-free: off: the app announces each step");
    expect(await tools.set_hands_free({ on: "true" })).toMatch(/Hands-free is on/);
    expect(fullContext(cook())).toContain("Hands-free: on: the app moves to each step by itself");
  });
});

describe("hands-free on", () => {
  it("moves on by itself when the next step's time comes, and starts waiting steps on time", async () => {
    at(2);
    cook().tick();
    expect(cur()).toBe("rice-1"); // rinse still has a minute

    at(3);
    cook().tick();                  // simmer is due: rinse is done, simmer becomes the step
    await vi.waitFor(() => expect(cook().doneIds).toContain("rice-1"));
    await settle();
    expect(spoken.some(t => /start Stovetop white rice: Simmer rice/.test(t))).toBe(true);
    cook().tick();                  // simmer is a waiting step whose time has come: its timer starts by itself
    await vi.waitFor(() => expect(Object.keys(cook().running)).toEqual(["rice-2"]));
    await settle();

    at(21.5);
    cook().tick();                  // the simmer timer ran out
    expect(cook().doneIds).toContain("rice-2");
    await settle();
    at(22.5);                       // the rest is planned 1 min after the simmer (18:22)
    cook().tick();                  // and the rest starts by itself
    await vi.waitFor(() => expect(Object.keys(cook().running)).toEqual(["rice-3"]));
  });

  it("going back pauses it on that step until Resume (or Next)", async () => {
    at(3);
    cook().tick();
    await vi.waitFor(() => expect(cook().doneIds).toContain("rice-1"));
    await settle();
    expect(await tools.previous_step({})).toMatch(/Back to: .*Rinse.*Hands-free is paused here/);
    expect(cook().pausedStepId).toBe("rice-1");
    expect(fullContext(cook())).toContain("Hands-free: on but paused");

    // going back re-plans from now: the simmer moves to 18:07. Well past it, hands-free still waits.
    expect(cook().timeline.find(t => t.id === "rice-2")!.start).toBe(-28);
    at(10);
    cook().tick();
    await settle();
    cook().tick();
    await settle();
    expect(cur()).toBe("rice-1");   // still on the rinse
    expect(cook().doneIds).not.toContain("rice-1");

    expect(await tools.resume({})).toMatch(/^Resumed\. .*Rinse/);
    cook().tick();
    await vi.waitFor(() => expect(cook().doneIds).toContain("rice-1"));

    // Next also resumes
    await cook().prev();
    expect(cook().pausedStepId).toBe("rice-1");
    await cook().next();
    expect(cook().pausedStepId).toBeNull();
  });

  it("the countertop button only silences", async () => {
    expect(await cook().counterButton()).toBe("Silenced.");
    expect(cur()).toBe("rice-1");
  });
});

describe("hands-free off", () => {
  it("announces Up next and waits for Done", async () => {
    cook().setHandsFree(false);
    spoken = [];
    at(3);
    cook().tick();
    cook().tick();
    await Promise.resolve();
    expect(cur()).toBe("rice-1");
    expect(cook().doneIds).toEqual([]);
    expect(spoken).toEqual(["Tell the cook now: Up next: Stovetop white rice: Simmer rice in 2.25 cups water with salt, covered, on low. Say next or tap Done when you're ready."]);

    at(10);
    cook().tick();
    expect(cur()).toBe("rice-1");   // still waiting, however late
    expect(spoken).toHaveLength(1); // and said once

    expect(await cook().next()).toMatch(/Next: .*Simmer rice/);
    expect(cook().doneIds).toEqual(["rice-1"]);
  });

  it("the countertop button acts as Done", async () => {
    cook().setHandsFree(false);
    expect(await cook().counterButton()).toMatch(/Next: .*Simmer rice/);
    expect(cook().doneIds).toEqual(["rice-1"]);
  });

  it("Back, Repeat and I'm behind work the same", async () => {
    cook().setHandsFree(false);
    await cook().next();
    expect(await tools.previous_step({})).toMatch(/^Back to: .*Rinse/);
    expect(cook().pausedStepId).toBeNull(); // nothing to pause when it doesn't move by itself
    expect(await tools.repeat_step({})).toMatch(/Rinse/);
    at(14);
    expect(await cook().behind()).toMatch(/moved dinner/);
  });
});
