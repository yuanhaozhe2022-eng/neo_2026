// lib/dishColor.ts: each dish keeps 1 colour everywhere (ring, timeline, cards, legend, current step card).
// The colour comes from the dish's place in tonight's list; the values are the --dish-N tokens in globals.css.
export const DISH_COLORS = 5;

export const dishIndex = (recipes: { slug: string }[], slug: string) =>
  Math.max(0, recipes.findIndex(r => r.slug === slug)) % DISH_COLORS;

/** CSS colour for a dish index, e.g. for style={{ background: dishColor(i) }}. */
export const dishColor = (i: number) => `var(--dish-${i % DISH_COLORS})`;

/** Tailwind-free class with the dish's background and readable text colour. */
export const dishClass = (i: number) => `dish-${i % DISH_COLORS}`;
