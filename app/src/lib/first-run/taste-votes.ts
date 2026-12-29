import type { Meta } from "@/lib/cinemeta";
import { setVote } from "@/lib/feed/preferences";
import type { TasteTitle } from "./taste-titles";

/**
 * Loves the titles picked in the taste step, and no longer those it loved before (`voted`) that are
 * picked no more. Answers what it loved now.
 */
export function voteTaste(picks: Meta[], voted: readonly Meta[]): Meta[] {
  for (const m of voted) if (!picks.some((p) => p.id === m.id)) setVote(m.id, null);
  for (const m of picks) {
    const anime = m.type === "anime" || (m as Partial<TasteTitle>).kind === "anime";
    setVote(m.id, "up", { name: m.name, type: m.type, anime: anime || undefined });
  }
  return picks;
}
