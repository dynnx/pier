// The colours behind the pages: the theme's own light, and the light of a title's picture.
import assert from "node:assert/strict";
import test from "node:test";
import {
  kindHue, LIGHT, pictureLight, readColor, SMALL, themeLight, themeLightAt, toLab, tonesOf, toRgb,
  type Lab,
} from "../src/lib/ground-color.ts";
import { GROUNDS } from "../src/lib/theme-ground.ts";
import { lightLimit } from "../src/lib/theme-contrast.ts";

const chroma = ([, a, b]: Lab) => Math.hypot(a, b);
const hue = ([, a, b]: Lab) => ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
const filled = (paint: (x: number, y: number) => number[]) =>
  Array.from({ length: SMALL.width * SMALL.height }, (_, i) => [
    ...paint(i % SMALL.width, Math.floor(i / SMALL.width)), 255,
  ]).flat();
const at = (px: Uint8ClampedArray, x: number, y: number): Lab => {
  const i = (Math.floor(y * LIGHT.height) * LIGHT.width + Math.floor(x * LIGHT.width)) * 4;
  return toLab([px[i], px[i + 1], px[i + 2]]);
};
const studio = tonesOf(readColor("#1b1d23")!, GROUNDS.studio);
const nord = tonesOf(readColor("#2e3440")!, GROUNDS.nord);

test("a colour comes back as it went in", () => {
  for (const rgb of [[27, 29, 35], [255, 255, 255], [200, 40, 90]] as const)
    assert.deepEqual(toRgb(toLab(rgb)).map(Math.round), [...rgb]);
  assert.ok(Math.abs(readColor("oklch(0.18 0.018 145)")![0] - 0.18) < 1e-9);
  assert.equal(readColor("var(--x)"), null);
});

test("the theme's own colour stays in the middle of the window", () => {
  for (const tones of [studio, nord]) {
    const middle = themeLightAt(tones, 0.55, 0.6);
    assert.ok(Math.abs(middle[0] - tones.mid[0]) < 0.03, String(middle));
    assert.ok(themeLightAt(tones, 0.1, 0.02)[0] > tones.mid[0] + 0.08);
    assert.ok(themeLightAt(tones, 0.98, 0.98)[0] < tones.mid[0] - 0.04);
  }
});

test("Studio's light is not blue, Nord's hardly more than Nord is", () => {
  assert.ok(studio.hi[2] > -0.002 && chroma(studio.hi) < 0.02);
  assert.ok(chroma(nord.hi) < chroma(nord.mid) * 1.2);
});

test("the gradient ends in a solid colour, so nothing shines through", () => {
  assert.match(themeLight(nord), /, linear-gradient\(rgb\(46 52 64\), rgb\(46 52 64\)\)$/);
});

test("greens go quiet, sea green turns to blue, dark yellow to amber", () => {
  const green = kindHue(readColor("oklch(0.5 0.1 130)")!);
  assert.ok(chroma(green) < 0.04);
  assert.ok(hue(kindHue(readColor("oklch(0.5 0.1 170)")!)) > 200);
  assert.ok(hue(kindHue(readColor("oklch(0.5 0.1 95)")!)) < 75);
  const red = readColor("oklch(0.5 0.1 20)")!;
  assert.ok(Math.abs(hue(kindHue(red)) - 20) < 0.01);
});

test("a title page takes its picture's colours, where the picture has them", () => {
  const px = pictureLight(filled((x) => (x < 24 ? [190, 70, 40] : [40, 80, 190])), nord);
  const [left, right] = [at(px, 0.08, 0.3), at(px, 0.92, 0.3)];
  assert.ok(left[1] > 0.03 && left[2] > 0.01, String(left));
  assert.ok(right[2] < -0.04, String(right));
  assert.ok(chroma(at(px, 0.08, 0.95)) > 0.025);
});

test("a picture without colour lends none", () => {
  const px = pictureLight(filled((x) => [x * 5, x * 5, x * 5]), studio);
  assert.ok(chroma(at(px, 0.5, 0.5)) < 0.012);
});

test("however bright the picture, the quiet text on it stays readable", () => {
  for (const [canvas, muted, subtle] of [
    ["#2e3440", "#b0b8c4", "#8b95a4"],
    ["#f6f3ee", "#5b5750", "#837e75"],
  ]) {
    const tokens = { "--color-canvas": canvas, "--color-ink-muted": muted, "--color-ink-subtle": subtle };
    const light = canvas === "#f6f3ee";
    const limit = lightLimit(tokens, light)!;
    const tones = tonesOf(readColor(canvas)!, {}, limit);
    const px = pictureLight(filled((x) => (x < 24 ? [255, 255, 255] : [0, 0, 0])), tones, limit);
    for (const [x, y] of [[0.02, 0.02], [0.3, 0.4], [0.98, 0.05], [0.98, 0.98]]) {
      const l = at(px, x, y)[0];
      assert.ok(light ? l >= limit - 0.01 : l <= limit + 0.01, `${canvas} ${x} ${y} ${l} ${limit}`);
    }
  }
});

test("a black theme gets a light too, a white one stays light", () => {
  assert.ok(tonesOf(readColor("#000000")!).hi[0] > 0.2);
  const white = tonesOf(readColor("#ffffff")!);
  assert.ok(white.light && white.lo[0] > 0.9);
});
