import type { PanelBox } from "./find";

const right = (b: PanelBox) => b.x + b.w;
const bottom = (b: PanelBox) => b.y + b.h;

/** Splits the boxes where a straight line goes between them all, a little overlap allowed. */
function rows(
  boxes: PanelBox[],
  from: (b: PanelBox) => number,
  to: (b: PanelBox) => number,
): PanelBox[][] {
  const sorted = [...boxes].sort((a, b) => from(a) - from(b));
  const out: PanelBox[][] = [];
  let end = -Infinity;
  for (const box of sorted) {
    // Slanted gaps let two boxes reach into each other a bit.
    const slack = Math.min(0.03, (to(box) - from(box)) * 0.2);
    if (out.length && from(box) < end - slack) out[out.length - 1].push(box);
    else out.push([box]);
    end = Math.max(end, to(box));
  }
  return out;
}

function read(boxes: PanelBox[], rtl: boolean): PanelBox[] {
  if (boxes.length < 2) return boxes;
  const down = rows(boxes, (b) => b.y, bottom);
  if (down.length > 1) return down.flatMap((row) => read(row, rtl));
  const across = rows(boxes, (b) => b.x, right);
  if (across.length > 1) {
    if (rtl) across.reverse();
    return across.flatMap((column) => read(column, rtl));
  }
  // Panels round a corner have no such line. Next is one that nothing stands before.
  const left = [...boxes];
  const out: PanelBox[] = [];
  const over = (a: PanelBox, b: PanelBox) =>
    Math.min(right(a), right(b)) - Math.max(a.x, b.x) > Math.min(a.w, b.w) * 0.15;
  const beside = (a: PanelBox, b: PanelBox) =>
    Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) > Math.min(a.h, b.h) * 0.15;
  const middle = (b: PanelBox) => b.x + b.w / 2;
  const before = (a: PanelBox, b: PanelBox) =>
    (over(a, b) && a.y + a.h / 2 < b.y + b.h / 2 && !beside(a, b)) ||
    // Beside each other, unless the second one already began higher up.
    (beside(a, b) &&
      !over(a, b) &&
      a.y <= b.y + 0.05 &&
      (rtl ? middle(a) > middle(b) : middle(a) < middle(b)));
  while (left.length) {
    const free = left.filter((b) => !left.some((a) => a !== b && before(a, b)));
    const pick = (free.length ? free : left).reduce((a, b) =>
      b.y < a.y - 0.02 || (Math.abs(b.y - a.y) <= 0.02 && (rtl ? b.x > a.x : b.x < a.x)) ? b : a,
    );
    out.push(pick);
    left.splice(left.indexOf(pick), 1);
  }
  return out;
}

/**
 * Panels in the order they are read: rows from the top, and in a row from the side the reader
 * starts on. `spread` is a picture of two pages, read one page after the other.
 */
export function orderPanels(boxes: PanelBox[], rtl: boolean, spread = false): PanelBox[] {
  if (spread && boxes.length > 1) {
    const reaches = boxes.some((b) => b.x < 0.44 && right(b) > 0.56);
    if (!reaches) {
      const first = boxes.filter((b) => b.x + b.w / 2 < 0.5);
      const second = boxes.filter((b) => b.x + b.w / 2 >= 0.5);
      const pages = rtl ? [second, first] : [first, second];
      return pages.flatMap((page) => read(page, rtl));
    }
  }
  return read(boxes, rtl);
}
