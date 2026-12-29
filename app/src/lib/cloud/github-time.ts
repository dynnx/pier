type Heard = { time: number; at: number };
let said: Heard | null = null;
/** Up to an hour late. A browser sees nothing better. */
let about: Heard | null = null;

/** The `Date` line of one of GitHub's answers, and the one that says when it counts anew. */
export function hearGitHubTime(line: string | null, reset: string | null = null): void {
  const at = performance.now();
  const time = Date.parse(line ?? "");
  const later = Number(reset) * 1000;
  if (time > 0) said = about = { time, at };
  else if (later > 0) about = { time: later, at };
}

const now = (heard: Heard | null): number | null =>
  heard && heard.time + Math.round(performance.now() - heard.at);

/**
 * What time GitHub says it is, from its last answer, in milliseconds. Null before the first one.
 * This device's own clock can be moved, and so is never asked.
 */
export const gitHubNow = (): number | null => now(said);

/** The same for what may be an hour off. */
export const gitHubAbout = (): number | null => now(about);
