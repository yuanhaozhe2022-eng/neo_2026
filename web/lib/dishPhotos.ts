// lib/dishPhotos.ts: alt text for dish pictures. A library photo carries its own description from
// web/public/dishes/index.json ("alt"); otherwise the demo dishes have one here, and any other dish uses its title.
const ALT: Record<string, string> = {
  broccoli: "Bowl of steamed broccoli",
  chicken: "Plate of spicy chicken stir fry",
  rice: "Pot of fluffy white rice",
};

export const dishAlt = (slug: string, title: string, photoAlt?: string) => photoAlt || ALT[slug] || title;
