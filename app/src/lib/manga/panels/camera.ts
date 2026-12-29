import { STRIP_ASPECT, type PagePanels, type PanelBox } from "./find";
import { orderPanels } from "./order";

export type Size = { width: number; height: number };
/** Where the page lies and how big it is, and the part of the screen left bright. */
export type Shot = {
  x: number;
  y: number;
  scale: number;
  hole: { x: number; y: number; w: number; h: number };
};
/** Kept as a part of the page, so it survives another window size and fits a strip as well. */
export type PanelPlace = { page: number; fraction: number };

export const WHOLE: PanelBox = { x: 0, y: 0, w: 1, h: 1 };
const STRIP_WIDTH = 880;
/** Tiny panels are not blown up until their dots show. */
const MOST_PAGE = 3.2;
const MOST_PIXELS = 2.6;

const isStrip = (page: Size) => page.height / page.width >= STRIP_ASPECT;
/** A strip is as wide here as it is when scrolled. */
const stripScale = (page: Size, screen: Size) => Math.min(screen.width, STRIP_WIDTH) / page.width;

const pad = (screen: Size) => ({
  x: Math.min(48, screen.width * 0.03),
  y: Math.min(28, screen.height * 0.03),
});

/** Every place the reader stops on this page, in order. Never empty. */
export function panelStops(page: PagePanels, screen: Size, rtl: boolean, spread = false) {
  const strip = isStrip(page);
  const boxes = page.boxes.length ? orderPanels(page.boxes, rtl, spread) : [WHOLE];
  if (!strip) return boxes;
  // A long part of a strip is read in steps that show a little of the last one again.
  const readable = stripScale(page, screen);
  return boxes.flatMap((box) => {
    const tall = box.h * page.height;
    if (screen.height / tall >= readable * 0.55) return [box];
    const step = Math.min(tall, screen.height / (readable * 0.8));
    const count = Math.max(1, Math.ceil((tall - step * 0.12) / (step * 0.88)));
    return Array.from({ length: count }, (_, i) => ({
      ...box,
      y: box.y + ((tall - step) * (count === 1 ? 0 : i / (count - 1))) / page.height,
      h: step / page.height,
    }));
  });
}

export function shotOf(box: PanelBox, page: Size, screen: Size, zoom = 1): Shot {
  const w = Math.max(1, box.w * page.width);
  const h = Math.max(1, box.h * page.height);
  const edge = pad(screen);
  const fit = (width: number, height: number) =>
    Math.min((screen.width - edge.x * 2) / width, (screen.height - edge.y * 2) / height);
  const whole = fit(page.width, page.height);
  const most = isStrip(page) ? stripScale(page, screen) : Math.min(whole * MOST_PAGE, MOST_PIXELS);
  const scale = Math.max(0.01, Math.min(fit(w, h), Math.max(whole, most))) * zoom;
  const x = Math.round(screen.width / 2 - (box.x * page.width + w / 2) * scale);
  const y = Math.round(screen.height / 2 - (box.y * page.height + h / 2) * scale);
  const margin = Math.min(edge.x, edge.y) * 0.4;
  const l = Math.max(0, Math.floor(x + box.x * page.width * scale - margin));
  const t = Math.max(0, Math.floor(y + box.y * page.height * scale - margin));
  const r = Math.min(screen.width, Math.ceil(x + (box.x * page.width + w) * scale + margin));
  const b = Math.min(screen.height, Math.ceil(y + (box.y * page.height + h) * scale + margin));
  return { x, y, scale, hole: { x: l, y: t, w: Math.max(1, r - l), h: Math.max(1, b - t) } };
}

/**
 * How far down the page the middle of each stop is, which is also what a scrolled strip keeps.
 * Stops as far down as another are set a hair apart, so each is found again.
 */
export function stopPlaces(stops: PanelBox[]): number[] {
  const used = new Set<number>();
  return stops.map((box) => {
    let at = Math.round(Math.min(0.999, Math.max(0.001, box.y + box.h / 2)) * 1_000);
    while (used.has(at)) at += at < 500 ? 1 : -1;
    used.add(at);
    return at / 1_000;
  });
}

/** The stop nearest to a place. 0 is always the first and 1 the last. */
export function stopAt(fraction: number, places: number[]): number {
  if (!(fraction > 0)) return 0;
  if (fraction >= 1) return places.length - 1;
  let best = 0;
  places.forEach((place, i) => {
    if (Math.abs(place - fraction) < Math.abs(places[best] - fraction)) best = i;
  });
  return best;
}
