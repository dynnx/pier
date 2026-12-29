/** Whether a sticky bar has reached the line it stops at, so the page now slides under it. */
export function isStuck({
  top,
  scrolled,
  scrollerTop,
  stop,
  padding = 0,
}: {
  top: number;
  scrolled: number;
  scrollerTop: number;
  stop: number;
  /** The scroller's own room at the top, which counts on top of the bar's stop. */
  padding?: number;
}): boolean {
  return scrolled > 0 && top - scrollerTop < padding + stop + 0.75;
}
