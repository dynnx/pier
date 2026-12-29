const DAY_MS = 86_400_000;

/** How far an answer of GitHub says that this device's clock runs ahead, when it is over a day. */
export function clockAhead(headers: Headers, now: number): number | null {
  const date = Date.parse(headers.get("date") ?? "");
  // A browser only shows this one, which is at most an hour later.
  const reset = Number(headers.get("x-ratelimit-reset")) * 1000;
  const theirs = date > 0 ? date : reset > 0 ? reset : null;
  if (theirs === null) return null;
  return now - theirs > DAY_MS ? now - theirs : 0;
}

let ahead = 0;

export function noteClockAhead(ms: number): void {
  ahead = ms;
}

/** The time to tell how old something is, as well as this device knows it. Without GitHub: `now`. */
export const knownTime = (now: number): number => now - ahead;
