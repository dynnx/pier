const SAVE_WAIT_MS = 5000;

/**
 * Writes a list that changes several times a second at most every few seconds. What counts,
 * like a finished download, goes out at once with `now`, and so does the rest when Pier closes.
 */
export function createSaver(write: () => void): { now: () => void; later: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const now = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    write();
  };
  const later = () => {
    timer ??= setTimeout(now, SAVE_WAIT_MS);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", () => {
      if (timer) now();
    });
  }
  return { now, later };
}
