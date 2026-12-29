import { useSyncExternalStore } from "react";

/** The last big update with a "What's new" page. A new one gives everybody the dot once. */
export const WHATS_NEW = "2026-12";

/**
 * Kept beside the settings, not in them: those sync and are backed up, and the normal Pier, which
 * has no "What's new", should never see any of this.
 */
const KEY = "pier.whats-new";

/** The update whose page was opened, and whether the button was taken out of the menu. */
export type Seen = { seen: string; off: boolean };

let raw: string | null | undefined;
let value: Seen = { seen: "", off: false };
const listeners = new Set<() => void>();

export function readSeen(): Seen {
  const now = localStorage.getItem(KEY);
  if (now === raw) return value;
  raw = now;
  try {
    const saved = JSON.parse(now ?? "{}");
    value = {
      seen: typeof saved?.seen === "string" ? saved.seen : "",
      off: saved?.off === true,
    };
  } catch {
    value = { seen: "", off: false };
  }
  return value;
}

export function writeSeen(change: Partial<Seen>): void {
  value = { ...readSeen(), ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
    raw = localStorage.getItem(KEY);
  } catch {
    // Full storage: it holds until Pier is closed.
  }
  for (const tell of listeners) tell();
}

/** A new Pier: nothing is news to somebody who never had an older one, so there is no dot. */
export function noDotForNewcomers(): void {
  if (localStorage.getItem(KEY) === null && !localStorage.getItem("harbor.settings"))
    writeSeen({ seen: WHATS_NEW });
}

export const useSeen = (): Seen =>
  useSyncExternalStore((tell) => {
    listeners.add(tell);
    return () => void listeners.delete(tell);
  }, readSeen);
