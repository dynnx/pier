import type { ResizeDir } from "@/lib/window";

export type PipBounds = { x: number; y: number; width: number; height: number };
export type PipSize = { width: number; height: number };

/** The small window's shape, the same rule as `pip_place.rs`. */
export function pipShape(width: number, height: number): number {
  return width > 0 && height > 0 ? Math.min(2.8, Math.max(0.75, width / height)) : 16 / 9;
}

/** The smallest window with this shape that its buttons still fit in. */
export function pipLeast(shape: number): PipSize {
  const width = Math.max(360, 180 * shape);
  return { width: Math.round(width), height: Math.round(width / shape) };
}

/**
 * Physical pixel bounds; keep the opposite edge fixed even at minimum size. With `shape` (width
 * through height) the window keeps it, so there is never anything but the picture in it.
 */
export function resizePipBounds(
  original: PipBounds,
  direction: ResizeDir,
  dx: number,
  dy: number,
  minimum: PipSize,
  shape?: number,
): PipBounds {
  const west = direction.includes("West");
  const east = direction.includes("East");
  const north = direction.includes("North");
  const south = direction.includes("South");
  let width = Math.max(minimum.width, original.width + (east ? dx : west ? -dx : 0));
  let height = Math.max(minimum.height, original.height + (south ? dy : north ? -dy : 0));
  if (shape) {
    // The side that was pulled further leads, and the other one follows.
    const byWidth = east || west ? width : 0;
    const byHeight = north || south ? height * shape : 0;
    const grown = Math.abs(byWidth - original.width) >= Math.abs(byHeight - original.width);
    width = byWidth && (grown || !byHeight) ? byWidth : byHeight;
    width = Math.round(Math.max(width, minimum.width, minimum.height * shape));
    height = Math.round(width / shape);
  }
  return {
    x: original.x + (west ? original.width - width : 0),
    y: original.y + (north ? original.height - height : 0),
    width,
    height,
  };
}
