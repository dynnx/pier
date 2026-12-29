/** Placeholder rows come only when the episodes take longer than this. */
export const CALM_MS = 140;

/** The one season that is marked: the clicked one at once, until the page has caught up. */
export function markedSeason(
  keys: string[],
  active: string,
  clicked: { key: string; from: string } | null,
): string {
  if (clicked && clicked.from === active && keys.includes(clicked.key)) return clicked.key;
  return active;
}

/** How many rows to hold open: what the season is said to have, within what fits a screen. */
export const rowsToHold = (count: number | undefined) => Math.min(24, Math.max(4, count || 8));

export type ListState = "ready" | "waiting" | "placeholder" | "failed";
/** What the place of the episodes shows. */
export function listState(s: { loading: boolean; count: number; waitedMs: number }): ListState {
  if (!s.loading) return s.count > 0 ? "ready" : "failed";
  return s.waitedMs < CALM_MS ? "waiting" : "placeholder";
}
