import assert from "node:assert/strict";
import { test } from "node:test";
import { findPanels, lookSize, type PanelBox } from "../src/lib/manga/panels/find.ts";
import { orderPanels } from "../src/lib/manga/panels/order.ts";
import { panelStops, shotOf, stopAt, stopPlaces, WHOLE } from "../src/lib/manga/panels/camera.ts";

type Rgb = [number, number, number];
const INK: Rgb = [12, 12, 14];
const W = 700;
const H = 1000;

/** A page drawn here: paper with noise like a scan, and panels full of shapes. */
function page(width = W, height = H, paper: Rgb = [250, 249, 246]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  const noise = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed % (n * 2 + 1)) - n;
  };
  const dot = (x: number, y: number, c: Rgb, rough = 4) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 4;
    const by = noise(rough);
    rgba[i] = c[0] + by;
    rgba[i + 1] = c[1] + by;
    rgba[i + 2] = c[2] + by;
    rgba[i + 3] = 255;
  };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) dot(x, y, paper);
  const fill = (x: number, y: number, w: number, h: number, c: (x: number, y: number) => Rgb) => {
    for (let v = y; v < y + h; v += 1) for (let u = x; u < x + w; u += 1) dot(u, v, c(u, v), 6);
  };
  const art = (x: number, y: number): Rgb => {
    const wave = 120 + 60 * Math.sin(x / 23) + 50 * Math.cos(y / 31);
    return [wave, wave * 0.9, wave * 0.8];
  };
  return {
    rgba,
    fill,
    /** A framed panel; `inside` paints it, white by default with a figure in it. */
    panel(x: number, y: number, w: number, h: number, inside: "art" | "white" = "art") {
      fill(x, y, w, h, () => INK);
      fill(x + 3, y + 3, w - 6, h - 6, inside === "art" ? art : () => paper);
      if (inside === "white") fill(x + w / 3, y + h / 3, w / 4, h / 3, () => INK);
    },
    find: () => findPanels(rgba, width, height),
  };
}

const px = (b: PanelBox, width = W, height = H) =>
  [b.x * width, b.y * height, b.w * width, b.h * height].map(Math.round);
function same(found: PanelBox[], wanted: number[][], width = W, height = H, off = 6) {
  assert.equal(found.length, wanted.length, JSON.stringify(found.map((b) => px(b, width, height))));
  found.forEach((b, i) =>
    px(b, width, height).forEach((v, k) =>
      assert.ok(Math.abs(v - wanted[i][k]) <= off, `${px(b, width, height)} is not ${wanted[i]}`),
    ),
  );
}

const GRID = [
  [40, 40, 300, 280],
  [360, 40, 300, 280],
  [40, 340, 620, 300],
  [40, 660, 200, 300],
  [260, 660, 400, 300],
];

test("a page in rows is found and read from the reader's side", () => {
  const p = page();
  for (const [x, y, w, h] of GRID) p.panel(x, y, w, h);
  const found = p.find();
  same(orderPanels(found, false), GRID);
  same(orderPanels(found, true), [GRID[1], GRID[0], GRID[2], GRID[4], GRID[3]]);
});

test("frames with nothing but white in them count as panels too", () => {
  const p = page();
  for (const [x, y, w, h] of GRID) p.panel(x, y, w, h, "white");
  same(orderPanels(p.find(), false), GRID);
});

test("pictures shaded with dots and lines are not cut into pieces", () => {
  const p = page();
  for (const [x, y, w, h] of GRID) p.panel(x, y, w, h, "white");
  const [a, , c, d, e] = GRID;
  for (const [x, y, w, h] of [a, c])
    for (let v = y + 8; v < y + h - 8; v += 8)
      for (let u = x + 8; u < x + w - 8; u += 8)
        // One row left out, as where a tone begins again.
        if (v !== y + 128) p.fill(u, v, 4, 3, () => [90, 90, 92]);
  for (const [x, y, w, h] of [d])
    for (let v = y + 14; v < y + h - 8; v += 14) p.fill(x, v, w, 5, () => INK);
  for (const [x, y, w, h] of [e])
    for (let u = x + 20; u < x + w - 8; u += 20) p.fill(u, y, 7, h, () => INK);
  same(orderPanels(p.find(), false), GRID);
});

test("black paper, and pictures that run off the page", () => {
  const p = page(W, H, [6, 6, 8]);
  const boxes = [
    [0, 0, 345, 480],
    [355, 0, 345, 480],
    [0, 490, 700, 510],
  ];
  for (const [x, y, w, h] of boxes)
    p.fill(x, y, w, h, (a, b) => [150 + (a % 60), 120, 90 + (b % 70)]);
  same(orderPanels(p.find(), true), [boxes[1], boxes[0], boxes[2]]);
});

test("a balloon over the gap does not glue two panels together", () => {
  const p = page();
  for (const [x, y, w, h] of GRID) p.panel(x, y, w, h);
  p.fill(120, 300, 70, 60, () => [251, 250, 247]);
  p.fill(120, 300, 70, 3, () => INK);
  p.fill(120, 357, 70, 3, () => INK);
  p.fill(120, 300, 3, 60, () => INK);
  p.fill(187, 300, 3, 60, () => INK);
  assert.equal(p.find().length, 5);
});

test("a frame round the whole page does not hide the panels in it", () => {
  const p = page();
  p.panel(10, 10, 680, 980, "white");
  p.fill(14, 14, 672, 972, () => [250, 249, 246]);
  for (const [x, y, w, h] of GRID) p.panel(x, y, w, h);
  assert.equal(p.find().length, 5);
});

test("a tall panel beside two small ones, and panels round a corner", () => {
  const tall: PanelBox[] = [
    { x: 0, y: 0, w: 0.48, h: 0.48 },
    { x: 0, y: 0.52, w: 0.48, h: 0.48 },
    { x: 0.52, y: 0, w: 0.48, h: 1 },
  ];
  assert.deepEqual(orderPanels(tall, true), [tall[2], tall[0], tall[1]]);
  assert.deepEqual(orderPanels(tall, false), tall);
  const a = { x: 0, y: 0, w: 0.64, h: 0.3 };
  const b = { x: 0.68, y: 0, w: 0.32, h: 0.64 };
  const c = { x: 0, y: 0.34, w: 0.3, h: 0.66 };
  const middle = { x: 0.34, y: 0.34, w: 0.3, h: 0.3 };
  const d = { x: 0.34, y: 0.68, w: 0.66, h: 0.32 };
  assert.deepEqual(orderPanels([d, middle, c, b, a], false), [a, b, c, middle, d]);
  assert.deepEqual(orderPanels([d, middle, c, b, a], true), [b, a, middle, c, d]);
});

test("two pages in one picture are read one after the other", () => {
  const at = (x: number, y: number) => ({ x, y, w: 0.2, h: 0.4 });
  const all = [at(0.03, 0.05), at(0.26, 0.05), at(0.03, 0.55), at(0.26, 0.55)].concat([
    at(0.54, 0.05),
    at(0.77, 0.05),
    at(0.54, 0.55),
    at(0.77, 0.55),
  ]);
  assert.deepEqual(orderPanels(all, false, true), all);
  assert.deepEqual(
    orderPanels(all, true, true),
    [5, 4, 7, 6, 1, 0, 3, 2].map((i) => all[i]),
  );
  assert.deepEqual(orderPanels(all, false, false).slice(0, 4), [all[0], all[1], all[4], all[5]]);
  const over = { x: 0.05, y: 0.05, w: 0.9, h: 0.4 };
  assert.equal(orderPanels([at(0.03, 0.55), over, at(0.77, 0.55)], true, true)[0], over);
});

test("one big picture, an open drawing and an empty page stay whole", () => {
  const splash = page();
  splash.panel(30, 30, 640, 940);
  assert.deepEqual(splash.find(), []);
  const open = page();
  for (let i = 0; i < 60; i += 1)
    open.fill(40 + ((i * 97) % 600), 40 + ((i * 61) % 880), 24, 5, () => INK);
  assert.deepEqual(open.find(), []);
  assert.deepEqual(page().find(), []);
  assert.deepEqual(findPanels(new Uint8ClampedArray(16), 2, 2), []);
  assert.deepEqual(panelStops({ boxes: [], width: 700, height: 1000 }, SCREEN, true), [WHOLE]);
});

test("words between panels are not skipped, a page number is", () => {
  const p = page();
  for (const [x, y, w, h] of [
    [40, 40, 620, 300],
    [40, 480, 620, 440],
  ])
    p.panel(x, y, w, h);
  for (let i = 0; i < 12; i += 1) p.fill(60 + i * 16, 380, 9, 14, () => INK);
  p.fill(340, 975, 20, 12, () => INK);
  for (let i = 0; i < 20; i += 1) p.fill(60 + i * 16, 14, 9, 14, () => INK);
  const found = p.find();
  const covers = (x: number, y: number) =>
    found.some((b) => {
      const [l, t, w, h] = px(b);
      return x >= l && x <= l + w && y >= t && y <= t + h;
    });
  assert.ok(covers(64, 386) && covers(245, 392) && covers(64, 20) && covers(370, 20));
  assert.ok(!covers(350, 980));
});

const SCREEN = { width: 1440, height: 900 };

test("a strip goes down picture by picture, and a long one in steps that overlap", () => {
  const p = page(400, 3000, [255, 255, 255]);
  p.panel(20, 30, 360, 400);
  p.panel(20, 520, 360, 2000);
  p.panel(20, 2600, 360, 380);
  const boxes = p.find();
  same(
    orderPanels(boxes, true),
    [
      [20, 30, 360, 400],
      [20, 520, 360, 2000],
      [20, 2600, 360, 380],
    ],
    400,
    3000,
  );
  const stops = panelStops({ boxes, width: 800, height: 6000 }, SCREEN, true);
  assert.ok(stops.length > 5);
  for (let i = 1; i < stops.length; i += 1) assert.ok(stops[i].y > stops[i - 1].y);
  const long = stops.slice(1, -1);
  for (let i = 1; i < long.length; i += 1)
    assert.ok(long[i].y < long[i - 1].y + long[i - 1].h, "something between two steps is skipped");
  assert.ok(Math.abs(long.at(-1)!.y + long.at(-1)!.h - (boxes[1].y + boxes[1].h)) < 0.001);
  // As wide as when it is scrolled, not as small as the whole strip in the window.
  for (const stop of stops) {
    const wide = shotOf(stop, { width: 800, height: 6000 }, SCREEN).scale * 800;
    assert.ok(wide >= 480 && wide <= 880.01, String(wide));
  }
  // One picture with no gap at all.
  const whole = panelStops({ boxes: [], width: 800, height: 6000 }, SCREEN, true);
  assert.ok(whole.length > 3);
  assert.equal(whole[0].y, 0);
});

test("a panel fills the window without leaving it, and a tiny one is not blown up", () => {
  const size = { width: 1400, height: 2000 };
  for (const screen of [SCREEN, { width: 390, height: 800 }, { width: 2560, height: 700 }]) {
    for (const box of [
      WHOLE,
      { x: 0.1, y: 0.1, w: 0.8, h: 0.2 },
      { x: 0.5, y: 0.2, w: 0.1, h: 0.7 },
    ]) {
      const shot = shotOf(box, size, screen);
      const l = shot.x + box.x * size.width * shot.scale;
      const t = shot.y + box.y * size.height * shot.scale;
      assert.ok(l >= 0 && l + box.w * size.width * shot.scale <= screen.width);
      assert.ok(t >= 0 && t + box.h * size.height * shot.scale <= screen.height);
      assert.ok(shot.hole.w <= screen.width && shot.hole.h <= screen.height);
    }
  }
  const whole = shotOf(WHOLE, size, SCREEN).scale;
  assert.ok(shotOf({ x: 0.4, y: 0.4, w: 0.02, h: 0.02 }, size, SCREEN).scale <= whole * 3.2 + 0.01);
});

test("the place in a page comes back, also where there are more or fewer stops", () => {
  for (const across of [1, 3])
    for (let count = 1; count <= 24; count += 1) {
      const places = stopPlaces(
        Array.from({ length: count }, (_, i) => {
          const row = Math.floor(i / across);
          return { x: (i % across) / across, y: row / count, w: 1 / across, h: 1 / count };
        }),
      );
      places.forEach((place, stop) => assert.equal(stopAt(place, places), stop));
    }
  const five = stopPlaces([0, 0.2, 0.4, 0.6, 0.8].map((y) => ({ x: 0, y, w: 1, h: 0.2 })));
  assert.equal(stopAt(1, five), 4);
  assert.equal(stopAt(0, five), 0);
  assert.equal(stopAt(Number.NaN, five), 0);
  // The same place, seen in a window where a strip is read in fewer steps.
  assert.equal(
    stopAt(
      five[3],
      stopPlaces([
        { x: 0, y: 0, w: 1, h: 0.5 },
        { x: 0, y: 0.5, w: 1, h: 0.5 },
      ]),
    ),
    1,
  );
});

test("a big page is made small first", () => {
  assert.deepEqual(lookSize(1520, 2160), { width: 760, height: 1080 });
  const strip = lookSize(800, 30_000);
  assert.ok(strip.width * strip.height <= 2_500_000 && strip.width > 200);
  assert.deepEqual(lookSize(300, 400), { width: 300, height: 400 });
});
