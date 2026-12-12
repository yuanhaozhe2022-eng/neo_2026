// The cook session end to end, the way the voice tools drive it (local scheduler, no network).
import { beforeEach, describe, expect, it, vi } from "vitest";

const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: () => null, length: 0,
};
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true });

const { useCook, setAnnouncer } = await import("../lib/store");
const rice = (await import("../lib/demo/rice.json")).default;
const chicken = (await import("../lib/demo/chicken.json")).default;
const broccoli = (await import("../lib/demo/broccoli.json")).default;
type R = Parameters<ReturnType<typeof useCook.getState>["addRecipe"]>[0];

const cook = () => useCook.getState();

describe("cook session", () => {
  beforeEach(() => {
    mem.clear();
    cook().reset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00"));
  });

  it("plans 3 dishes for 7pm and walks through them", async () => {
    for (const r of [rice, chicken, broccoli]) cook().addRecipe(r as R);
    const said = await cook().setDinner("7pm");
    expect(said).toMatch(/Dinner at 7:00 PM. Start at 6:26 PM with: Rinse/);
    expect(cook().timeline).toHaveLength(8);

    expect(cook().amount("soy sauce")).toBe("2 tablespoons of soy sauce");
    expect(cook().amount("salt")).toMatch(/for the Stovetop white rice, and salt, to taste for the Steamed broccoli/);

    vi.setSystemTime(new Date("2026-12-12T18:26:00"));
    await cook().startCooking();
    expect(cook().current()).toMatch(/Rinse 1.5 cups rice/);

    // hands-on step done -> next is cutting chicken
    expect(await cook().next()).toMatch(/Next: .*Cut 600 g chicken/);
    const next = await cook().next(); // chicken cut -> simmer rice (waiting step) is next
    expect(next).toMatch(/Simmer rice/);
    const s = await cook().next(); // starting the simmer starts a timer
    expect(s).toMatch(/Timer set for 18 minutes/);
    expect(Object.keys(cook().running)).toEqual(["rice-2"]);

    // go back un-does the last step
    expect(await cook().prev()).toMatch(/Back to: .*Simmer rice/);
    expect(cook().running).toEqual({});
  });

  it("pushes dinner when the cook is behind, and fires callouts once", async () => {
    for (const r of [rice, chicken, broccoli]) cook().addRecipe(r as R);
    await cook().setDinner("7pm");
    const spoken: string[] = [];
    setAnnouncer(t => spoken.push(t));
    await cook().startCooking();

    vi.setSystemTime(new Date("2026-12-12T18:27:00"));
    cook().tick();
    expect(spoken).toEqual(["Tell the cook now: start Stovetop white rice: Rinse 1.5 cups rice until the water runs clear."]);
    cook().tick();
    expect(spoken).toHaveLength(1);

    vi.setSystemTime(new Date("2026-12-12T18:40:00")); // 14 min late, nothing done
    expect(await cook().behind()).toMatch(/moved dinner to 7:14/);
    setAnnouncer(null);
  });

  it("timer for a waiting step marks it done when it runs out", async () => {
    cook().addRecipe(rice as R);
    await cook().setDinner("asap");
    await cook().startCooking();
    await cook().next(); // rinse done
    await cook().next(); // simmer started (18 min)
    vi.setSystemTime(Date.now() + 18 * 60_000 + 1000);
    cook().tick();
    expect(cook().doneIds).toContain("rice-2");
    expect(cook().timers).toHaveLength(0);
  });

  it("renames slugs so 2 copies of a dish don't clash", () => {
    cook().addRecipe(rice as R);
    cook().addRecipe(rice as R);
    const ids = cook().recipes.flatMap(r => r.steps.map(s => s.id));
    expect(new Set(ids).size).toBe(6);
    expect(cook().recipes[1].steps[1].after).toEqual(["rice-2-1"]);
  });
});
