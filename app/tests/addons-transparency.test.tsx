import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ReactNode } from "react";
import { JSDOM } from "jsdom";

class Watch {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watch, IntersectionObserver: Watch });
const people = await import("./helpers/two-people.tsx");
Object.assign(window, { ResizeObserver: Watch, IntersectionObserver: Watch });
const { act, mount, twoPeople, wait } = people;
const { artColors, backgroundTone, colorsAsArt, luminance, MAX_LUMINANCE, pageArt } =
  await import("../src/lib/living-color.ts");
const { REDUCED_TRANSPARENCY } = await import("../src/lib/transparency.ts");
const { InFront, PageColour, useLent } = await import("../src/views/addons/browse/living.tsx");
const { AddonWindow } = await import("../src/views/addons/browse/addon-window.tsx");
const { PageTop } = await import("../src/views/addons/browse/window-parts.tsx");

let reduced = false;
window.matchMedia = ((query: string) => ({
  matches: query === REDUCED_TRANSPARENCY && reduced,
  addEventListener() {},
  removeEventListener() {},
})) as never;

const css = readFileSync(new URL("../src/views/addons/browse/browse.css", import.meta.url), "utf8");
const rules = [
  ...new JSDOM(`<style>${css}</style>`).window.document.styleSheets[0]!.cssRules,
] as unknown as CSSStyleRule[];
/** What a class gets with these marks on the page, the last rule that says it. */
function says(marks: Record<string, string>, markup: string, name: string): string {
  const { document } = new JSDOM(markup).window;
  for (const [key, value] of Object.entries(marks))
    document.documentElement.setAttribute(key, value);
  const el = document.body.firstElementChild!;
  let found = "";
  for (const rule of rules)
    if (rule.selectorText && !rule.selectorText.includes("::") && el.matches(rule.selectorText))
      found = rule.style.getPropertyValue(name) || found;
  return found.trim();
}
const DARK = {
  "data-addons-ground": "",
  "data-theme-preset": "studio",
  "data-theme-mode": "dark",
};
const ROOM = '<div class="ab-room"></div>';

test("the page paints the approved ground, and nothing at all over a background picture or colour", () => {
  assert.equal(says(DARK, ROOM, "background"), "var(--ab-ground)");
  for (const mark of ["data-living-color", "data-own-background"])
    assert.equal(
      says({ ...DARK, "data-harbor-backdrop": "", [mark]: "" }, ROOM, "background"),
      "none",
    );
  // The light look comes with a background of its own; this page keeps the approved one.
  assert.equal(
    says(
      {
        ...DARK,
        "data-theme-preset": "minui",
        "data-theme-mode": "light",
        "data-harbor-backdrop": "",
      },
      ROOM,
      "background",
    ),
    "var(--ab-ground)",
  );
});

test("one place says the ground: the page and the window take it from there", () => {
  assert.equal(css.match(/#1c1e25 45%/g)!.length, 1);
  assert.match(
    says(DARK, '<div class="ab-window studio-title-panel"></div>', "background"),
    /--ab-ground/,
  );
});

test("with Transparency on, the bar of a window takes the colour the window has up there", () => {
  const bar = rules.filter(
    (rule) =>
      rule.selectorText?.includes("data-living-color") &&
      rule.selectorText.includes(".ab-window[data-past] .ab-window-tools"),
  );
  assert.equal(bar.length, 1);
  assert.match(bar[0]!.cssText, /--living-bar-start/);
});

/** White at some strength over a colour. */
const over = (rgb: number[], strength: number) =>
  rgb.map((value) => value + (255 - value) * strength);
const contrast = (a: number[], b: number[]) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};
test("words stay readable on the colour of very bright and very dark artwork, on cards too", () => {
  const quiet = css.match(/data-living-color\][^{]*\{[^}]*--color-ink-subtle: #([0-9a-f]{6})/)![1]!;
  const words = [0, 2, 4].map((at) => parseInt(quiet.slice(at, at + 2), 16));
  const living = css.match(
    /data-living-color\][^{]*\{[^}]*--ab-card: rgb\(255 255 255 \/ ([\d.]+)\);[^}]*--ab-card-near: rgb\(255 255 255 \/ ([\d.]+)\)/s,
  );
  assert.ok(living, "a card is a veil over the colour");
  assert.ok(+living[1]! >= 0.06, "enough of a fill to be seen");
  for (const colour of [
    "255 255 255",
    "255 240 0",
    "0 255 80",
    "255 0 60",
    "0 40 255",
    "4 4 6",
    "60 20 10",
  ]) {
    const page = backgroundTone(`rgb(${colour})`)!.match(/\d+/g)!.map(Number);
    assert.ok(luminance(page) <= MAX_LUMINANCE, colour);
    for (const veil of [0, +living[1]!, +living[2]!])
      assert.ok(contrast(words, over(page, veil)) >= 4.5, `${colour} under ${veil}`);
  }
});

const FIRST = colorsAsArt("#ff0000");
const OTHER = colorsAsArt("#00ff00");
function Lends({ art }: { art: string }) {
  useLent(art);
  return null;
}
const page = (children: ReactNode, active = true) => (
  <InFront.Provider value={active}>
    <PageColour />
    {children}
  </InFront.Provider>
);
const during = async (
  children: ReactNode,
  work: () => void | Promise<void>,
  on = true,
  more = {},
) => {
  twoPeople("Pier");
  const close = await mount(children);
  await act(async () => people.chosen.update({ livingColor: on, ...more }));
  await wait();
  try {
    await work();
  } finally {
    await close();
  }
};

test("the banner in front lends its colours; without one the page is calm charcoal", async () => {
  await during(page(<Lends art={FIRST} />), () => assert.equal(pageArt(), FIRST));
  await during(page(null), () => {
    const calm = artColors(pageArt())!;
    assert.ok(calm.length >= 2);
    for (const colour of calm) {
      const [r, g, b] = colour.match(/\d+/g)!.map(Number);
      assert.ok(Math.max(r!, g!, b!) - Math.min(r!, g!, b!) < 24, "grey, not a colour");
    }
  });
  await during(page(<Lends art={OTHER} />, false), () =>
    assert.equal(pageArt(), undefined, "a page behind another lends nothing"),
  );
});

const windowOf = (
  <AddonWindow label="Harbour" onClose={() => {}}>
    <PageTop name="Harbour" main={null} facts={[]} background="https://x.test/wide.jpg" />
  </AddonWindow>
);
const colour = () => document.querySelector(".ab-window .living-color");
test("a window takes the colours of its own picture, only while Transparency shows", async () => {
  await during(windowOf, () => assert.ok(colour()));
  await during(windowOf, () => assert.ok(!colour()), false);
  reduced = true;
  await during(windowOf, () => assert.ok(!colour()));
  reduced = false;
  await during(windowOf, () => assert.ok(!colour()), true, {
    theme: {
      preset: "minui",
      backgroundImage: null,
      backgroundDim: 0.65,
      fontPair: "inter",
      customColors: null,
    },
  });
});
