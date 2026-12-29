import { useSyncExternalStore } from "react";

const KEY = "harbor.downloads.atOnce.v1";
const listeners = new Set<() => void>();

/** What can be picked; 0 is no limit. */
export const AT_ONCE = [1, 2, 3, 5, 0] as const;
const FIRST = 3;

/** How many videos download at the same time on this device. The rest wait their turn. */
export function atOnce(): number {
  try {
    const kept = Number(localStorage.getItem(KEY) ?? FIRST);
    return (AT_ONCE as readonly number[]).includes(kept) ? kept : FIRST;
  } catch {
    return FIRST;
  }
}

export function setAtOnce(next: number): void {
  try {
    localStorage.setItem(KEY, String(next));
  } catch {
    // Stays as it was.
  }
  for (const listener of listeners) listener();
}

export function onAtOnceChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useAtOnce = (): number => useSyncExternalStore(onAtOnceChange, atOnce, atOnce);
