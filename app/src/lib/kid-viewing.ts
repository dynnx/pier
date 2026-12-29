import { useLayoutEffect } from "react";
import type { Meta } from "./cinemeta";
import { closeForKid } from "./kids-rating";

/**
 * One parent PIN is for one viewing. It lasts while the title is in the player or its sources are
 * being chosen again, and ends when the player is closed.
 */
let open: readonly string[] = [];
/** The TV shell's list of sources, which a player that asked for another one leaves behind. */
let choosing: string | null = null;
/** What the player began with, by the id it was asked for. */
const begun = new Map<string, Meta>();
const watchers = new Set<(id: string) => void>();

function endWhatClosed(): void {
  for (const [id, title] of begun) {
    if (open.includes(id) || choosing === id) continue;
    begun.delete(id);
    if (closeForKid(title)) for (const watcher of watchers) watcher(id);
  }
}

export function viewingBegins(id: string, title: Meta): void {
  begun.set(id, title);
  choosing = null;
}

/** The player closed to have another source chosen for this title, or null: the list was closed. */
export function chooseAnotherSource(id: string | null): void {
  if (choosing === id) return;
  choosing = id;
  if (id === null) endWhatClosed();
}

/** Tells which title is over that the parent PIN had opened. */
export function onViewingOver(watcher: (id: string) => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

/** `ids`: the titles the player and the page of sources are open for. */
export function useOpenViewings(ids: string[]): void {
  const key = ids.join("\n");
  useLayoutEffect(() => {
    open = ids;
    endWhatClosed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
