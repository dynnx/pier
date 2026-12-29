/** A part of a page, in fractions of its width and height. */
export type PanelBox = { x: number; y: number; w: number; h: number };
export type PagePanels = {
  /** In no order yet. Empty where the panels are unclear, or the page is one picture. */
  boxes: PanelBox[];
  /** Size of the page itself. */
  width: number;
  height: number;
};

/** Height over width from where a page is a strip and not a page. */
export const STRIP_ASPECT = 2.2;

/** The size a page is looked at. Bigger finds nothing more and takes longer. */
export function lookSize(width: number, height: number): { width: number; height: number } {
  const strip = height / width >= STRIP_ASPECT;
  const across = Math.min(width, strip ? 420 : width > height ? 1100 : 760);
  // Some strips are one picture of 30,000 lines.
  const scale = Math.min(across / width, Math.sqrt(2_400_000 / (width * height)));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

type Box = { l: number; t: number; r: number; b: number };
type Color = [number, number, number];

/** JPEG noise and grey paper stay under this, a drawn line does not. */
const NEAR = 30;
const MAX_PANELS = 24;

const wide = (a: Box) => a.r - a.l;
const high = (a: Box) => a.b - a.t;
const area = (a: Box) => Math.max(0, wide(a)) * Math.max(0, high(a));
const join = (a: Box, b: Box): Box => ({
  l: Math.min(a.l, b.l),
  t: Math.min(a.t, b.t),
  r: Math.max(a.r, b.r),
  b: Math.max(a.b, b.b),
});
const shared = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) *
  Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
const gapBetween = (a: Box, b: Box) =>
  Math.max(0, Math.max(a.l, b.l) - Math.min(a.r, b.r)) +
  Math.max(0, Math.max(a.t, b.t) - Math.min(a.b, b.b));

/** The color there is most of along the edge of the page. */
function paperColor(rgba: Uint8ClampedArray, width: number, height: number): Color {
  const bins = new Map<number, [number, number, number, number]>();
  const deep = Math.max(2, Math.round(width * 0.012));
  const look = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    const key = ((rgba[i] >> 4) << 8) | ((rgba[i + 1] >> 4) << 4) | (rgba[i + 2] >> 4);
    const bin = bins.get(key);
    if (bin) {
      bin[0] += rgba[i];
      bin[1] += rgba[i + 1];
      bin[2] += rgba[i + 2];
      bin[3] += 1;
    } else bins.set(key, [rgba[i], rgba[i + 1], rgba[i + 2], 1]);
  };
  for (let y = 0; y < height; y += 1)
    for (let d = 0; d < deep; d += 1) {
      look(d, y);
      look(width - 1 - d, y);
    }
  for (let x = 0; x < width; x += 1)
    for (let d = 0; d < Math.min(deep, height); d += 1) {
      look(x, d);
      look(x, height - 1 - d);
    }
  let most: [number, number, number, number] = [255, 255, 255, 0];
  for (const bin of bins.values()) if (bin[3] > most[3]) most = bin;
  const n = Math.max(1, most[3]);
  return [most[0] / n, most[1] / n, most[2] / n];
}

/** 1 where the page has the color of its paper. */
function paperMask(rgba: Uint8ClampedArray, count: number, [r, g, b]: Color): Uint8Array {
  const mask = new Uint8Array(count);
  for (let i = 0, p = 0; i < count; i += 1, p += 4)
    if (
      rgba[p + 3] < 8 ||
      (Math.abs(rgba[p] - r) <= NEAR &&
        Math.abs(rgba[p + 1] - g) <= NEAR &&
        Math.abs(rgba[p + 2] - b) <= NEAR)
    )
      mask[i] = 1;
  return mask;
}

/** Boxes round everything that paper running in from the edge does not reach. */
function islands(mask: Uint8Array, width: number, height: number): Box[] {
  const count = width * height;
  // 0 drawn, 1 paper inside something, 2 paper from the edge, 3 seen
  const state = mask.slice();
  const stack = new Int32Array(count);
  let top = 0;
  const seed = (i: number) => {
    if (state[i] === 1) {
      state[i] = 2;
      stack[top++] = i;
    }
  };
  for (let x = 0; x < width; x += 1) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  while (top > 0) {
    const i = stack[--top];
    const x = i % width;
    if (x > 0) seed(i - 1);
    if (x < width - 1) seed(i + 1);
    if (i >= width) seed(i - width);
    if (i < count - width) seed(i + width);
  }
  // One pixel off every edge, so a stray line across a gap does not tie two panels together.
  const solid = new Uint8Array(count);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (state[i] === 2) continue;
      solid[i] =
        (x > 0 && state[i - 1] === 2) ||
        (x < width - 1 && state[i + 1] === 2) ||
        (y > 0 && state[i - width] === 2) ||
        (y < height - 1 && state[i + width] === 2)
          ? 0
          : 1;
    }
  const found: Box[] = [];
  for (let start = 0; start < count; start += 1) {
    if (!solid[start]) continue;
    const box: Box = { l: width, t: height, r: 0, b: 0 };
    solid[start] = 0;
    stack[top++] = start;
    while (top > 0) {
      const i = stack[--top];
      const x = i % width;
      const y = (i - x) / width;
      if (x < box.l) box.l = x;
      if (x >= box.r) box.r = x + 1;
      if (y < box.t) box.t = y;
      if (y >= box.b) box.b = y + 1;
      if (x > 0 && solid[i - 1]) {
        solid[i - 1] = 0;
        stack[top++] = i - 1;
      }
      if (x < width - 1 && solid[i + 1]) {
        solid[i + 1] = 0;
        stack[top++] = i + 1;
      }
      if (i >= width && solid[i - width]) {
        solid[i - width] = 0;
        stack[top++] = i - width;
      }
      if (i < count - width && solid[i + width]) {
        solid[i + width] = 0;
        stack[top++] = i + width;
      }
    }
    found.push({
      l: Math.max(0, box.l - 1),
      t: Math.max(0, box.t - 1),
      r: Math.min(width, box.r + 1),
      b: Math.min(height, box.b + 1),
    });
  }
  return found;
}

/**
 * Cuts a box along straight bands of paper that something reaches across: a balloon over the gap,
 * or a frame round the whole page. The band has drawing right up to it on both sides.
 */
function split(mask: Uint8Array, width: number, box: Box, small: number, depth = 0): Box[] {
  if (depth > 5) return [box];
  const thin = Math.max(3, Math.round(small * 0.09));
  for (const across of [true, false]) {
    const from = across ? box.t : box.l;
    const to = across ? box.b : box.r;
    const length = across ? wide(box) : high(box);
    if (to - from < small * 2 || length < small) continue;
    const paper = (line: number) => {
      let n = 0;
      if (across) {
        const row = line * width;
        for (let x = box.l; x < box.r; x += 1) n += mask[row + x];
      } else for (let y = box.t; y < box.b; y += 1) n += mask[y * width + line];
      return n / length;
    };
    // A frame or a full picture, while a row of dots lets the paper through.
    const solid = (first: number, end: number) => {
      for (let line = Math.max(from, first); line < Math.min(to, end); line += 1)
        if (paper(line) < 0.35) return true;
      return false;
    };
    const cuts: Array<[number, number]> = [];
    let open = -1;
    let edge = from;
    let pattern = false;
    for (let line = from; line <= to && !pattern; line += 1) {
      const clear = line < to && paper(line) >= 0.84;
      if (clear && open < 0) open = line;
      if (clear || open < 0) continue;
      const start = open;
      open = -1;
      // Only a gap with panels on both sides, not the white in an open drawing.
      if (line - start < thin || line - start > small) continue;
      if (!solid(start - 3, start) || !solid(line, line + 3)) continue;
      // Gaps closer together than a panel is wide are dots or lines a picture is shaded with.
      if (start - edge < small && cuts.length) pattern = true;
      if (start - edge < small || to - line < small) continue;
      cuts.push([start, line]);
      edge = line;
    }
    if (pattern) continue;
    if (!cuts.length) continue;
    const parts: Box[] = [];
    let at = from;
    for (const [end, next] of [...cuts, [to, to] as [number, number]]) {
      parts.push(across ? { ...box, t: at, b: end } : { ...box, l: at, r: end });
      at = next;
    }
    return parts.flatMap((part) => split(mask, width, part, small, depth + 1));
  }
  return [box];
}

/** Joins what belongs together until nothing changes. */
function gather(boxes: Box[], together: (a: Box, b: Box) => boolean): Box[] {
  const out = [...boxes];
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < out.length; i += 1)
      for (let j = out.length - 1; j > i; j -= 1)
        if (together(out[i], out[j])) {
          out[i] = join(out[i], out[j]);
          out.splice(j, 1);
          again = true;
        }
  }
  return out;
}

const nested = (a: Box, b: Box) => shared(a, b) > 0.55 * Math.min(area(a), area(b));

function panelsOn(mask: Uint8Array, width: number, height: number): Box[] | null {
  const strip = height / width >= STRIP_ASPECT;
  const pageArea = width * Math.min(height, width * 1.5);
  const small = Math.round(Math.min(width, height) * 0.07);
  const isPanel = (b: Box) =>
    wide(b) >= small && high(b) >= small && area(b) >= pageArea * (strip ? 0.03 : 0.018);
  const speck = Math.max(3, width * 0.006);
  const found = islands(mask, width, height).filter((b) => wide(b) > speck || high(b) > speck);
  // Hundreds of loose pieces are a drawing without frames.
  if (found.length > 1500) return null;
  let panels = gather(found.filter(isPanel), nested).flatMap((b) => split(mask, width, b, small));
  const inside = (b: Box) => panels.some((p) => shared(b, p) >= area(b) * 0.95);
  const bits = found.filter((b) => !isPanel(b) && !inside(b));
  const near = width * (strip ? 0.05 : 0.022);
  if (bits.length <= 400) {
    let groups = gather(bits, (a, b) => gapBetween(a, b) <= near);
    if (!strip && panels.length) {
      // A page number stands alone at the edge of the page. Words there are part of the story.
      const edge = height * 0.045;
      groups = groups.filter(
        (b) =>
          high(b) >= edge ||
          wide(b) > width * 0.09 ||
          (b.b > edge * 1.4 && b.t < height - edge * 1.4) ||
          panels.some((p) => gapBetween(b, p) < height * 0.006),
      );
    }
    // A drawing without a frame is a stop of its own. Words go with the panel they hang on.
    const drawn = (g: Box) =>
      isPanel(g) && (!panels.length || bits.some((b) => high(b) >= small && shared(b, g) > 0));
    const words = groups.filter((g) => !drawn(g));
    const loose = bits.filter((b) => words.some((g) => shared(b, g) > 0));
    panels.push(...groups.filter(drawn));
    // Closest first, so a line of words follows the line under it into the right panel.
    const reach = loose.map((bit) => {
      let to = -1;
      let distance = Infinity;
      panels.forEach((p, i) => {
        const d = gapBetween(bit, p);
        if (d < distance) [to, distance] = [i, d];
      });
      return { bit, to, distance };
    });
    while (reach.length && panels.length) {
      let next = 0;
      for (let i = 1; i < reach.length; i += 1)
        if (reach[i].distance < reach[next].distance) next = i;
      const [{ bit, to }] = reach.splice(next, 1);
      panels[to] = join(panels[to], bit);
      for (const other of reach) {
        const d = gapBetween(other.bit, bit);
        if (d < other.distance) [other.to, other.distance] = [to, d];
      }
    }
  } else if (!strip) return null;
  panels = gather(panels, nested);
  if (strip) return panels.length ? panels : null;
  if (panels.length < 2 || panels.length > MAX_PANELS) return null;

  const all = panels.reduce(join);
  let covered = 0;
  for (let i = 0; i < panels.length; i += 1) {
    covered += area(panels[i]);
    for (let j = 0; j < i; j += 1) {
      const both = shared(panels[i], panels[j]);
      if (both > 0.3 * Math.min(area(panels[i]), area(panels[j]))) return null;
      covered -= both;
    }
  }
  // Paper all over between the pieces: this is an open drawing, not a page in panels.
  return covered >= 0.62 * area(all) && area(all) >= 0.3 * width * height ? panels : null;
}

/** Finds the panels on a page. `rgba` is the page at `lookSize`. */
export function findPanels(rgba: Uint8ClampedArray, width: number, height: number): PanelBox[] {
  if (width < 60 || height < 60 || rgba.length !== width * height * 4) return [];
  const edge = paperColor(rgba, width, height);
  const papers: Color[] = [edge];
  for (const other of [
    [255, 255, 255],
    [0, 0, 0],
  ] as Color[])
    if (Math.max(...edge.map((v, i) => Math.abs(v - other[i]))) > NEAR) papers.push(other);
  let best: Box[] | null = null;
  for (const paper of papers) {
    const panels = panelsOn(paperMask(rgba, width * height, paper), width, height);
    if (panels && (!best || panels.length > best.length)) best = panels;
    if (best && paper === edge) break;
  }
  return (best ?? []).map((b) => ({
    x: b.l / width,
    y: b.t / height,
    w: wide(b) / width,
    h: high(b) / height,
  }));
}
