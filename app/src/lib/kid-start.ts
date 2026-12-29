import { useEffect, useState } from "react";
import type { PlayerSrc } from "./view";

/** What a child's page was opened instead of. A link has no page to start it from again. */
let held: { page: string; src: PlayerSrc } | null = null;

export function holdStart(page: string, src: PlayerSrc | null): void {
  held = src && { page, src };
}

/** What this page starts once the parent PIN is typed. A later visit to it starts nothing. */
export function useHeldStart(page: string): PlayerSrc | null {
  const [src] = useState(() => (held?.page === page ? held.src : null));
  useEffect(() => holdStart("", null), []);
  return src;
}
