// One place decides what lies behind every theme (src/lib/theme-ground.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import { pictureLight, readColor, SMALL, toRgb } from "../src/lib/ground-color.ts";
import { groundOf, laidGround, layGround, lendGround, subscribeGround } from "../src/lib/theme-ground.ts";
import {
  applyTheme,
  CHARCOAL,
  DEFAULT_THEME,
  hasGround,
  setCharcoal,
  THEME_PRESETS,
  type ThemeSettings,
} from "../src/lib/theme.ts";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const root = document.documentElement;
const value = (name: string) => root.style.getPropertyValue(name);
const nord: ThemeSettings = { ...DEFAULT_THEME, preset: "nord" };

test("every theme without a wallpaper is lit in its own colour", () => {
  for (const preset of Object.keys(THEME_PRESETS) as ThemeSettings["preset"][]) {
    applyTheme({ ...DEFAULT_THEME, preset });
    assert.ok(hasGround({ ...DEFAULT_THEME, preset }), preset);
    assert.match(value("--ground-page"), /gradient/, preset);
    assert.match(value("--ground-side"), /^rgb/, preset);
  }
  applyTheme({ ...DEFAULT_THEME, preset: "stremio" });
  assert.ok(value("--ground-page").startsWith(`${THEME_PRESETS.stremio.background?.image}, linear-gradient(rgb(`));
});

test("Studio's charcoal is what its light is made from", () => {
  applyTheme({ ...DEFAULT_THEME, preset: "studio" });
  setCharcoal(true);
  assert.deepEqual(laidGround()?.tones.mid, readColor(CHARCOAL["--color-canvas"]));
  setCharcoal(false);
});

test("a picture of one's own, a wallpaper and another layout keep what they had", () => {
  for (const theme of [
    { ...nord, backgroundImage: "mine.jpg" },
    { ...nord, ownLayouts: true },
    { ...nord, preset: "studio-academy" as ThemeSettings["preset"] },
  ]) {
    applyTheme(theme);
    assert.equal(hasGround(theme), false);
    assert.equal(laidGround(), null);
    assert.equal(value("--ground-page"), "");
  }
});

test("colours somebody mixed themselves stay as they are, and their quiet text stays readable", () => {
  const colors = { ...THEME_PRESETS.nord.tokens, "--color-canvas": "#404652", "--color-ink-subtle": "#8f96a3" };
  const faint = groundOf("custom", colors)!;
  const strong = groundOf("custom", { ...colors, "--color-ink-subtle": "#ffffff", "--color-ink-muted": "#ffffff" })!;
  assert.ok(faint.tones.hi[0] < strong.tones.hi[0]);
  assert.ok(faint.tones.hi[0] >= faint.tones.mid[0]);
});

const light = (rgb: ArrayLike<number>) => {
  const f = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
};
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
/** What the browser makes of a colour or of a color-mix() of two. */
function shown(css: string, on: number[]): number[] {
  const one = (text: string): number[] => {
    const see = /^rgba\(([\d.]+), ?([\d.]+), ?([\d.]+), ?([\d.]+)\)$/.exec(text);
    if (see) return [1, 2, 3].map((i) => +see[i] * +see[4] + on[i - 1] * (1 - +see[4]));
    return toRgb(readColor(text)!).map(Number);
  };
  const mixed = /^color-mix\(in srgb, (.+?) (\d+)%, (.+)\)$/.exec(css);
  if (!mixed) return one(css);
  const [a, b, part] = [one(mixed[1]), one(mixed[3]), +mixed[2] / 100];
  return a.map((v, i) => v * part + b[i] * (1 - part));
}

test("no picture, however bright or loud, leaves the quiet text harder to read than before", () => {
  const loud = [[255, 255, 255], [255, 210, 40], [255, 30, 30], [40, 90, 255], [60, 255, 240], [0, 0, 0]];
  const picture = Array.from({ length: SMALL.width * SMALL.height }, (_, i) => [
    ...loud[Math.floor(((i % SMALL.width) / SMALL.width) * loud.length)], 255,
  ]).flat();
  for (const preset of Object.keys(THEME_PRESETS) as ThemeSettings["preset"][]) {
    applyTheme({ ...DEFAULT_THEME, preset });
    const ground = laidGround()!;
    const px = pictureLight(picture, ground.tones, ground.limit);
    for (const [name, floor] of [["--color-ink-muted", 4.5], ["--color-ink-subtle", 3]] as const) {
      const before = THEME_PRESETS[preset].tokens;
      const flat = [...toRgb(ground.tones.mid)];
      const today = contrast(light(shown(before[name], flat)), light(flat));
      let worst = 99;
      for (let i = 0; i < px.length; i += 4 * 97) {
        const on = [px[i], px[i + 1], px[i + 2]];
        worst = Math.min(worst, contrast(light(shown(value(name), on)), light(on)));
      }
      assert.ok(worst >= Math.min(floor, today) - 0.12, `${preset} ${name} ${worst.toFixed(2)} was ${today.toFixed(2)}`);
    }
  }
});

test("a title's picture stands in for the light until it goes", () => {
  applyTheme(nord);
  const own = value("--ground-page");
  lendGround(root, "url(x)");
  assert.equal(value("--ground-page"), "url(x)");
  applyTheme(nord);
  assert.equal(value("--ground-page"), "url(x)");
  lendGround(root, null);
  assert.equal(value("--ground-page"), own);
});

test("only a real change is told, and nothing is left behind", () => {
  applyTheme(nord);
  let told = 0;
  const stop = subscribeGround(() => told++);
  applyTheme(nord);
  assert.equal(told, 0);
  layGround(root, null);
  assert.equal(told, 1);
  assert.equal(value("--ground-bar"), "");
  stop();
});

test("the menu, the bars and the page all take theirs from it", () => {
  const css = read("themes/studio/studio.css");
  for (const name of ["page", "side", "bar"])
    assert.match(css, new RegExp(`--ground-${name}: var\\(--color-canvas\\);`));
  assert.match(read("components/theme-backdrop.tsx"), /<GroundLight ground=/);
  const polish = read("themes/studio/polish.css");
  assert.doesNotMatch(polish, /data-solid[^{]*main \{/);
  assert.ok((polish.match(/background: var\(--ground-page\);\n\s+background-attachment: fixed;/g)?.length ?? 0) >= 1);
  assert.doesNotMatch(read("components/ground-light.css"), /infinite|blur\(/);
});
