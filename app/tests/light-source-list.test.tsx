import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

const { FormatBadge, RuleBadgeChip } = await import("../src/components/format-badge.tsx");
const { BETA_THEMES, FEATURED_CUSTOM_THEMES, TEMPLATE_THEMES, THEME_PRESETS, isLightColor } =
  await import("../src/lib/theme.ts");

const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
/** What the rules with exactly this selector say, the last one first. */
const bodyOf = (selector: string, holds: string): string => {
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  const hit = [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].find(
    ([, name, body]) => flat(name) === selector && body.includes(holds),
  );
  assert.ok(hit, `${selector} with ${holds}`);
  return hit[2];
};
const token = (body: string, name: string) =>
  new RegExp(`${name}:\\s*([^;]+);`).exec(body)?.[1].trim() ?? "";

type Lch = [number, number, number];
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const hexRgb = (hex: string) =>
  [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
const hexLch = (hex: string): Lch => {
  const [r, g, b] = hexRgb(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    Math.hypot(x, y),
    Math.atan2(y, x),
  ];
};
const lchRgb = ([l, c, h]: Lch) => {
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ].map((v) => Math.min(1, Math.max(0, v)));
};
const light = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contrast = (one: number[], two: number[]) => {
  const [low, high] = [light(one), light(two)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

test("a child's list of sources marks the pick in the page's dark teal (BUG 768)", () => {
  const page = bodyOf('[data-kids="on"]', "--color-canvas");
  const list = bodyOf('html [data-kids="on"] [data-source-page]', "--color-accent");
  assert.equal(token(list, "--color-accent"), "var(--color-ink)");
  const ink = /oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(token(page, "--color-ink"))!;
  const teal: Lch = [Number(ink[1]), Number(ink[2]), (Number(ink[3]) * Math.PI) / 180];
  assert.ok(contrast(lchRgb(teal), hexRgb(token(page, "--color-canvas"))) >= 4.5);
});

test("every light theme's accent can be read in the list of sources (BUG 768)", () => {
  const list = bodyOf('html[data-theme-mode="light"] [data-source-page]', "--color-accent");
  const most = Number(/min\(l, ([\d.]+)\)/.exec(token(list, "--color-accent"))?.[1]);
  const themes = [
    ...Object.values(THEME_PRESETS),
    ...BETA_THEMES,
    ...FEATURED_CUSTOM_THEMES,
    ...TEMPLATE_THEMES,
  ];
  const pale = themes.filter((one) => isLightColor(one.tokens["--color-canvas"]));
  assert.ok(pale.length >= 2);
  for (const { id, tokens } of pale) {
    const [l, c, h] = hexLch(tokens["--color-accent"]);
    const seen = contrast(lchRgb([Math.min(l, most), c, h]), hexRgb(tokens["--color-canvas"]));
    assert.ok(seen >= 4.5, `${id}: ${seen.toFixed(2)}`);
  }
});

test("Pier's own badges follow the page, the ones someone added keep their colors (BUG 768)", () => {
  const drawn = renderToStaticMarkup(<FormatBadge kind="4k-uhd" />);
  assert.match(drawn, /filter:var\(--badge-filter, drop-shadow/);
  const rule = { id: "a", name: "Mine", pattern: "x", enabled: true } as const;
  const own = renderToStaticMarkup(
    <RuleBadgeChip rule={{ ...rule, image: "data:image/png;base64,AA==" } as never} />,
  );
  assert.match(own, /filter:drop-shadow/);
  assert.match(
    renderToStaticMarkup(<RuleBadgeChip rule={rule as never} />),
    /color:var\(--badge-words, #fff\)/,
  );
  assert.match(
    renderToStaticMarkup(<RuleBadgeChip rule={{ ...rule, tagColor: "#102030" } as never} />),
    /color:#fff/,
  );
  // Over a film the page is black in every theme.
  assert.equal(
    token(
      bodyOf(
        "html :is([data-harbor-player], [data-bp-player-surface], [data-bp-player-page])",
        "--badge-filter",
      ),
      "--badge-filter",
    ),
    "initial",
  );
});
