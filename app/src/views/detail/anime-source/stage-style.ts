import type { CSSProperties } from "react";

/**
 * The place of the video in its page has the picture's own shape, so there are no black bars. Very
 * wide and upright pictures stop at a shape the page can still be read with.
 */
export const stageStyle = (shape: number): CSSProperties =>
  ({
    "--stage-shape": shape > 0 ? Math.min(2.6, Math.max(1, shape)).toFixed(4) : "1.7778",
  }) as CSSProperties;
