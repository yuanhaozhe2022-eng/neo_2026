// lib/allergies.ts: the cook's allergy list. One list of strings, newest first, kept under its own
// localStorage key (the same key the app used before, so nothing is lost). The cook's spelling is kept for
// display; comparing is trim + lowercase. Also the matcher the guardrails use: "peanuts" catches "peanut
// butter", "eggs" catches "2 egg", and the common groups catch their usual ingredients ("tree nuts" ->
// almonds, "wheat/gluten" -> flour and pasta).

export const ALLERGY_KEY = "cook.allergies.v1";

/** The common ones, offered as quick-add chips. */
export const COMMON_ALLERGIES = ["peanuts", "tree nuts", "milk", "eggs", "wheat/gluten", "soy", "fish", "shellfish", "sesame"];

export const allergyKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Anything that was saved before (a list, a comma-separated string, JSON of either) as a clean list. */
export function migrateAllergies(raw: unknown): string[] {
  let v = raw;
  if (typeof v === "string") {
    try { v = JSON.parse(v); } catch { /* a plain "peanut, sesame" string */ }
  }
  const items = Array.isArray(v) ? v.flatMap(x => (typeof x === "string" ? x.split(",") : []))
    : typeof v === "string" ? v.split(",") : [];
  const out: string[] = [];
  for (const x of items) {
    const name = x.trim().replace(/\s+/g, " ");
    if (name && !out.some(o => allergyKey(o) === allergyKey(name))) out.push(name);
  }
  return out;
}

/** New entry first; empty entries and duplicates (any case or spacing) are ignored. */
export function withAllergy(list: string[], name: string): string[] {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean || list.some(a => allergyKey(a) === allergyKey(clean))) return list;
  return [clean, ...list];
}

export const withoutAllergy = (list: string[], name: string) => list.filter(a => allergyKey(a) !== allergyKey(name));

/** Put a removed entry back where it was (Undo). */
export function restoreAllergy(list: string[], name: string, index: number): string[] {
  if (list.some(a => allergyKey(a) === allergyKey(name))) return list;
  const out = [...list];
  out.splice(Math.max(0, Math.min(index, out.length)), 0, name);
  return out;
}

export function loadAllergyList(): string[] {
  try {
    const raw = localStorage.getItem(ALLERGY_KEY);
    if (raw != null) return migrateAllergies(raw);
    // older versions also kept a copy inside the saved cook session
    const session = JSON.parse(localStorage.getItem("cook.session.v1") ?? "null") as { state?: { allergies?: unknown } } | null;
    return migrateAllergies(session?.state?.allergies ?? []);
  } catch { return []; }
}

export function saveAllergyList(list: string[]) {
  try { localStorage.setItem(ALLERGY_KEY, JSON.stringify(list)); } catch { /* storage full or blocked: the list still works until reload */ }
}

// ---- matching ingredients against the list

const GROUPS: Record<string, string[]> = {
  "peanut": ["peanut"],
  "tree nut": ["tree nut", "almond", "cashew", "walnut", "pecan", "hazelnut", "pistachio", "macadamia", "brazil nut", "pine nut", "praline", "marzipan"],
  "milk": ["milk", "dairy", "butter", "buttermilk", "cheese", "cream", "yogurt", "yoghurt", "ghee", "whey", "parmesan", "mozzarella", "cheddar", "ricotta", "feta"],
  "dairy": ["milk", "dairy", "butter", "cheese", "cream", "yogurt", "yoghurt", "ghee", "whey"],
  "egg": ["egg", "mayonnaise", "mayo", "meringue"],
  "wheat": ["wheat", "flour", "bread", "breadcrumb", "panko", "pasta", "spaghetti", "noodle", "couscous", "semolina", "tortilla", "soy sauce", "barley", "rye"],
  "gluten": ["gluten", "wheat", "flour", "bread", "breadcrumb", "panko", "pasta", "spaghetti", "noodle", "couscous", "semolina", "tortilla", "soy sauce", "barley", "rye"],
  "soy": ["soy", "soya", "tofu", "edamame", "miso", "tempeh"],
  "fish": ["fish", "salmon", "tuna", "cod", "anchovy", "tilapia", "halibut", "trout", "sardine", "mackerel", "haddock"],
  "shellfish": ["shellfish", "shrimp", "prawn", "crab", "lobster", "scallop", "clam", "mussel", "oyster", "crawfish", "crayfish"],
  "sesame": ["sesame", "tahini"],
};

// a word that looks like the allergen but isn't it ("peanut butter" has no milk, "rice flour" has no wheat)
const NOT: Record<string, RegExp> = {
  butter: /\b(peanut|nut|almond|cashew|apple|cocoa|shea) butter/,
  milk: /\b(coconut|almond|oat|rice|soy|cashew) milk/,
  cream: /\b(coconut|ice) cream|cream of tartar/,
  flour: /\b(rice|almond|coconut|corn|chickpea|tapioca|potato|buckwheat|oat) flour/,
  noodle: /\b(rice|glass|cellophane|shirataki) noodle/,
  pasta: /\b(rice|chickpea|lentil) pasta/,
};

const singular = (w: string) => w.replace(/(ies)$/, "y").replace(/(sh|ch|x|s)es$/, "$1").replace(/([^s])s$/, "$1");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every term one list entry should catch: "wheat/gluten" -> both groups, "Peanuts" -> peanut. */
function termsFor(entry: string): string[] {
  const parts = allergyKey(entry).split(/\s*[/,]\s*|\s+or\s+/).filter(Boolean);
  return parts.flatMap(p => {
    const one = p.split(" ").map(singular).join(" ");
    return GROUPS[one] ?? GROUPS[p] ?? [one];
  });
}

/** The list entries an ingredient name hits (whole words, singular or plural). */
export function allergiesHit(ingredient: string, allergies: string[]): string[] {
  const name = ingredient.toLowerCase();
  return allergies.filter(a => a.trim()).filter(a => termsFor(a).some(term => {
    const re = new RegExp(`\\b${escape(term)}(s|es)?\\b`);
    if (!re.test(name)) return false;
    const not = NOT[term];
    // still a hit if the word also appears on its own ("butter and peanut butter")
    return !not || name.replace(new RegExp(not.source, "g"), "").match(re) != null;
  }));
}
