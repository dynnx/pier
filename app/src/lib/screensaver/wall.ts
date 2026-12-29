import { titleArt } from "@/lib/title-art";

type Shelf = { id: string; poster?: string };

/** With fewer than this it is no wall, and the usual pictures are shown. */
export const WALL_LEAST = 8;
/** Enough to fill a screen; a library of thousands is not all loaded for it. */
export const WALL_MOST = 48;

/** One picture per title, the chosen one first, in another order every time. */
export function wallOf(shelf: readonly Shelf[], random: () => number = Math.random): string[] {
  const pictures = new Set<string>();
  for (const { id, poster } of shelf) {
    const url = titleArt(id, "poster") ?? poster;
    if (url) pictures.add(url);
  }
  const all = [...pictures];
  const out: string[] = [];
  while (all.length > 0 && out.length < WALL_MOST)
    out.push(...all.splice(Math.floor(random() * all.length), 1));
  return out.length < WALL_LEAST ? [] : out;
}
