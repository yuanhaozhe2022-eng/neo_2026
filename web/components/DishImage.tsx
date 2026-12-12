"use client";
// The dish's picture (lib/photos.ts), or a plain charcoal block with its first letter when there's none.
import { useState } from "react";
import { dishAlt } from "@/lib/dishPhotos";
import { useDishPhoto } from "@/lib/photos";
import type { Recipe } from "@/lib/types";

export function DishImage({ recipe, className = "", letterClass = "text-5xl", decorative = false }:
  { recipe: Recipe; className?: string; letterClass?: string; decorative?: boolean }) {
  const photo = useDishPhoto(recipe);
  const [broken, setBroken] = useState<string | null>(null); // the src that failed to load
  if (!photo?.src || broken === photo.src) return (
    <div aria-hidden className={`flex items-center justify-center bg-[#525258] font-bold text-[#f7f8f8] ${letterClass} ${className}`}>
      {recipe.title.trim().charAt(0).toUpperCase() || "?"}
    </div>
  );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- recipe sites' own images and our library files, shown as they are
    <img src={photo.src} alt={decorative ? "" : dishAlt(recipe.slug, recipe.title, photo.alt)} loading="lazy" decoding="async"
      referrerPolicy="no-referrer" onError={() => setBroken(photo.src)} className={`object-cover ${className}`} />
  );
}
