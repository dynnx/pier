/** How many sources are drawn at once. The rest is drawn on the way down. */
export const STREAM_PAGE = 60;

// Rows below the ring that are there at once, so the next press has somewhere to go.
const BELOW = 12;

/**
 * How many rows of a new list to draw. Every add-on that answers makes a new list, and the row the
 * ring is on may stand further down in it: cut off above that row, the ring would jump to the top.
 */
export function bpStreamsShown(keys: readonly string[], held: string | null): number {
  const at = held === null ? -1 : keys.indexOf(held);
  if (at < 0) return STREAM_PAGE;
  return Math.max(STREAM_PAGE, Math.ceil((at + 1 + BELOW) / STREAM_PAGE) * STREAM_PAGE);
}
