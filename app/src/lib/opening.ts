import { setItemWithRecovery } from "@/lib/storage-recovery";

/** What shows while Pier starts: only the mark, or the pier at this hour. */
export type OpeningStyle = "mark" | "pier";
/** Per device, read by the script in index.html before anything else is loaded. */
export const OPENING_KEY = "harbor.opening.v1";
const CHANGED = "pier:opening";

/** Only the mark, unless somebody chose the pier. */
export function openingStyle(saved: string | null): OpeningStyle {
  return saved === "pier" ? "pier" : "mark";
}

export function readOpening(): OpeningStyle {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(OPENING_KEY);
  } catch {
    /* The default. */
  }
  return openingStyle(saved);
}

export function saveOpening(style: OpeningStyle): void {
  try {
    setItemWithRecovery(OPENING_KEY, style);
  } catch {
    /* No room at all: the choice stays what it was. */
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** The server version: what the start page can read in this browser before the server has answered. */
export function keepOpeningHere(): void {
  try {
    const flags = JSON.parse(localStorage.getItem("harbor.onboarding") ?? "null");
    localStorage.setItem("harbor.startup.opening.v2", flags?.onboarded ? readOpening() : "");
    // From when the pier was the default: it says nothing about what somebody chose.
    localStorage.removeItem("harbor.startup.opening");
  } catch {
    /* The plain start. */
  }
}

export function subscribeOpening(listener: () => void): () => void {
  const storage = (event: StorageEvent) => {
    if (event.key === OPENING_KEY) listener();
  };
  window.addEventListener(CHANGED, listener);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener("storage", storage);
  };
}

/** Runs once when a key or a click skips the opening, also when that was before the app was there. */
export function onOpeningSkip(run: () => void): () => void {
  if ((window as { __pierOpeningSkipped?: boolean }).__pierOpeningSkipped) {
    run();
    return () => {};
  }
  window.addEventListener("pier:opening-skip", run, { once: true });
  return () => window.removeEventListener("pier:opening-skip", run);
}
