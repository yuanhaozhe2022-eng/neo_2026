// lib/types.ts
export type Ingredient = {
  name: string;        // "soy sauce"
  amount: number | null; // 2
  unit: string | null;   // "tbsp"
  note?: string;       // "low sodium"
};

export type Step = {
  id: string;          // "rice-2"  (dish slug + index, unique across all dishes)
  dish: string;        // "rice"
  text: string;        // "Bring 2 cups water to a boil"
  minutes: number;     // how long this step takes
  active: boolean;     // true = needs your hands, false = waiting (boiling, baking, resting)
  after: string[];     // step ids that must finish before this one starts
};

export type Recipe = {
  slug: string;        // "rice"
  title: string;
  servings: number | null;
  ingredients: Ingredient[];
  steps: Step[];
  sourceUrl?: string;
};

export type ScheduledStep = Step & {
  start: number;       // minutes relative to dinner time, negative (-35 = 35 min before)
  end: number;
};

export type CookSession = {
  recipes: Recipe[];
  dinnerAt: string;    // ISO time, e.g. "2026-12-12T19:00:00-05:00"
  timeline: ScheduledStep[];
  currentIndex: number; // where the cook is in the timeline
  doneIds: string[];
  allergies: string[];  // every rewrite, tuner change and upgrade must avoid these
};
