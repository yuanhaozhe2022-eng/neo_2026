// lib/substitutions.ts: trust rule 4. The AI picks swaps from this list; it can't make up a ratio.
// STARTER LIST: person B checks every line against a reputable cooking reference before the demo
// and adds the source in `ref`. Common, widely published swaps only.
export type Substitution = { missing: string; use: string; note: string; bakingSafe: boolean; ref?: string };

export const SUBSTITUTIONS: Substitution[] = [
  { missing: "1 egg (binding, baking)", use: "1 tbsp ground flaxseed + 3 tbsp water, rested 5 min", note: "denser crumb; not for meringue or custard", bakingSafe: true },
  { missing: "1 egg (binding, baking)", use: "1/4 cup unsweetened applesauce", note: "adds moisture and slight sweetness", bakingSafe: true },
  { missing: "1 egg (savory binding: meatballs, patties)", use: "2 tbsp breadcrumbs + 1 tbsp milk", note: "", bakingSafe: false },
  { missing: "1 cup buttermilk", use: "1 cup milk + 1 tbsp lemon juice or white vinegar, rested 5 min", note: "", bakingSafe: true },
  { missing: "1 cup sour cream", use: "1 cup plain full-fat yogurt", note: "", bakingSafe: true },
  { missing: "1 cup heavy cream (in sauces)", use: "3/4 cup milk + 1/4 cup melted butter", note: "won't whip", bakingSafe: false },
  { missing: "1 tsp baking powder", use: "1/4 tsp baking soda + 1/2 tsp cream of tartar", note: "", bakingSafe: true },
  { missing: "1 tbsp fresh herbs", use: "1 tsp dried herbs", note: "add earlier in cooking", bakingSafe: true },
  { missing: "1 clove garlic", use: "1/8 tsp garlic powder", note: "", bakingSafe: true },
  { missing: "1 tbsp soy sauce", use: "1 tbsp tamari, or 1 tbsp coconut aminos", note: "tamari is usually gluten-free; aminos are sweeter and less salty", bakingSafe: true },
  { missing: "1 tbsp rice vinegar", use: "1 tbsp apple cider vinegar", note: "", bakingSafe: true },
  { missing: "1 tbsp lemon juice", use: "1 tbsp lime juice, or 1/2 tbsp white vinegar", note: "", bakingSafe: true },
  { missing: "1 cup chicken stock", use: "1 cup water + 1 tsp bouillon paste or 1 cube", note: "saltier: cut added salt", bakingSafe: false },
  { missing: "1 tbsp cornstarch (thickening)", use: "2 tbsp all-purpose flour", note: "cook 1-2 min longer", bakingSafe: false },
  { missing: "1 cup brown sugar", use: "1 cup white sugar + 1 tbsp molasses", note: "", bakingSafe: true },
  { missing: "1 tbsp chili garlic sauce", use: "1 tsp red pepper flakes + 1 clove garlic, minced", note: "", bakingSafe: true },
];

export const substitutionText = () =>
  SUBSTITUTIONS.map(s => `- missing ${s.missing}: use ${s.use}${s.note ? ` (${s.note})` : ""}${s.bakingSafe ? "" : " [not for baking]"}`).join("\n");
