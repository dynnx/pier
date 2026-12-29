import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { backgroundTone, luminance } from "../src/lib/living-color.ts";
import { isStuck } from "../src/lib/stuck.ts";

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

/** The rules that take a page's own black away while Transparency is on. */
const { document: styled } = new JSDOM(`<style>${read("themes/studio/studio.css")}</style>`).window;
const clear = [...styled.styleSheets[0].cssRules].filter(
  (rule) =>
    rule.selectorText?.includes("data-living-color") &&
    rule.style.backgroundColor === "transparent",
);

/** Whether the first element with this class lets the color behind the pages through. */
function seeThrough(markup, selector, transparency = true) {
  const { document } = new JSDOM(`<div class="harbor-layer-active">${markup}</div>`).window;
  document.documentElement.toggleAttribute("data-living-color", transparency);
  const element = document.querySelector(selector);
  return clear.some((rule) => element.matches(rule.selectorText));
}

const mains = (path) =>
  [...read(path).matchAll(/<main\b[^>]*?className="([^"]+)"/g)].map(
    ([, name]) => `<main class="${name}"></main>`,
  );

for (const [page, path] of [
  ["Sports", "views/sports.tsx"],
  ["the first question on Sports", "views/sports/access-gate.tsx"],
  ["a game while it loads", "views/sports/sports-skeletons.tsx"],
  ["a game from Sports", "views/sports/hub-event-page.tsx"],
  ["a game from Live TV", "views/live/match-detail-view.tsx"],
  ["an esports match", "views/sports/esports-match.tsx"],
]) {
  test(`${page} lets the color through with Transparency on, and only then`, () => {
    // A page without a background of its own has nothing in the way.
    const pages = mains(path).filter((main) => !main.includes('"sh-page"'));
    assert.ok(pages.length, "the page is still a <main> with a plain class name");
    for (const main of pages) {
      assert.equal(seeThrough(main, "main"), true, main);
      assert.equal(seeThrough(main, "main", false), false, main);
    }
  });
}

test("the day bar on the Sports schedule has no black strip of its own either", () => {
  const page = '<main class="sports-hub"><div class="sh-date-dock"></div></main>';
  assert.equal(seeThrough(page, ".sh-date-dock"), true);
  assert.equal(seeThrough(page, ".sh-date-dock", false), false);
});

test("cards and dialogs keep their fill, so the words on them stay readable", () => {
  const page =
    '<main class="sports-hub"><div class="sh-event-card"></div><div class="sh-carousel"></div></main>';
  assert.equal(seeThrough(page, ".sh-event-card"), false);
  assert.equal(seeThrough(page, ".sh-carousel"), false);
  // A team's games in its dialog use the page's class name on a plain box.
  assert.equal(seeThrough('<div class="sports-hub"></div>', ".sports-hub"), false);
});

const shell = read("views/detail/studio/title-panel.tsx");
/** The title's own outer box, as a full page or as the floating panel. */
function surface(kind) {
  const names = [...shell.matchAll(/"(studio-title-[^"]*)"/g)].map(([, name]) => name);
  const name = names.find((one) => one.split(" ").includes(`studio-title-${kind}`));
  assert.ok(name, kind);
  return `<div class="${name}"></div>`;
}

test("a title opened as a full page lets the color through with Transparency on", () => {
  assert.match(surface("page"), /studio-title-page/);
  assert.equal(seeThrough(surface("page"), ".studio-title-page"), true);
  assert.equal(seeThrough(surface("page"), ".studio-title-page", false), false);
});

test("a title in the floating panel stays solid over the page it was opened from", () => {
  assert.equal(seeThrough(surface("panel"), ".studio-title-panel"), false);
});

/** The rules that let a banner's picture and its shade fade out instead of ending in black. */
const fades = [...styled.styleSheets[0].cssRules].filter(
  (rule) =>
    rule.selectorText?.includes("data-living-color") &&
    /linear-gradient\(.*transparent/s.test(rule.cssText.match(/[^-]mask-image:([^;]+)/)?.[1] ?? ""),
);
function fadesOut(markup, selector) {
  const { document } = new JSDOM(`<div class="harbor-layer-active">${markup}</div>`).window;
  document.documentElement.toggleAttribute("data-living-color", true);
  const element = document.querySelector(selector);
  return fades.some((rule) => element.matches(rule.selectorText));
}
/** The class names as the page's own source writes them, so a rename breaks the test. */
function used(path, ...names) {
  const source = read(path);
  for (const name of names) assert.match(source, new RegExp(`["\\s]${name}["\\s]`), name);
}
const games = (inside) =>
  `<div class="games-workspace"><main class="games-view">${inside}</main></div>`;

test("Games lets the color through with Transparency on, and only then", () => {
  const page = games("");
  assert.equal(seeThrough(page, ".games-view"), true);
  assert.equal(seeThrough(page, ".games-view", false), false);
});

for (const [banner, path, name, parts] of [
  ["Games' first banner", "game-showcase.tsx", "games-home-hero", ["games-showcase-shade"]],
  ["a game's page", "game-detail.tsx", "games-detail-hero", ["games-hero-shade"]],
  [
    "a console's page",
    "game-console-page.tsx",
    "games-console-hero",
    ["games-console-hero-art", "games-console-hero-shade"],
  ],
  ["ROMs", "game-rom-hero.tsx", "games-rom-hero", ["games-rom-hero-art", "games-rom-hero-shade"]],
  ["ROM hacks", "game-hack-hub.tsx", "games-hack-lead", ["games-hack-scene", "games-hack-shade"]],
]) {
  test(`${banner}: the banner has no black ground and fades out at the bottom`, () => {
    used(`views/games/${path}`, name, ...parts);
    const page = games(
      `<section class="${name}">${parts.map((part) => `<div class="${part}"></div>`).join("")}<p></p></section>`,
    );
    assert.equal(seeThrough(page, `.${name}`), true);
    assert.equal(seeThrough(page, `.${name}`, false), false);
    for (const part of parts) assert.equal(fadesOut(page, `.${part}`), true, part);
    assert.equal(fadesOut(page, "p"), false, "the words do not fade");
  });
}

test("Games' moving pictures have no black behind them and fade out too", () => {
  used("views/games/game-showcase-media.tsx", "games-showcase-scenes");
  const page = games(
    '<section class="games-home-hero"><div class="games-showcase-scenes"><div class="games-home-scene"></div></div></section>',
  );
  assert.equal(seeThrough(page, ".games-home-scene"), true);
  assert.equal(fadesOut(page, ".games-showcase-scenes"), true);
});

test("covers, search boxes and windows in Games keep their fill", () => {
  const page = games(
    '<div class="game-picker-lead"></div><div class="games-rom-cover"></div><div class="gam-search"></div>',
  );
  for (const name of ["game-picker-lead", "games-rom-cover", "gam-search"])
    assert.equal(seeThrough(page, `.${name}`), false, name);
});

test("Books: the library's banner and a book's page fade out instead of ending in black", () => {
  used("views/ebook.tsx", "ebook-hero-paper-shape");
  const page =
    '<main><section class="ebook-library-hero"><svg class="ebook-hero-paper-shape"></svg><p></p></section></main>';
  assert.equal(fadesOut(page, ".ebook-hero-paper-shape"), true);
  assert.equal(fadesOut(page, "p"), false);
  const header = read("views/ebook.tsx").match(/const studioHeader = \(\s*<div[^>]*>\s*(<div[^>]*>)/)?.[1];
  const name = header?.match(/className="([^"]+)"/)?.[1];
  assert.ok(name, "the picture behind a book's title");
  assert.equal(fadesOut(`<main><div id="art" class="${name}"></div></main>`, "#art"), true);
});

test("Manga: the top banner and a title's page, loading or loaded, fade out as well", () => {
  // The layer behind a banner's words holds its picture and the shades that end in black.
  const layers = (path) =>
    [...read(path).matchAll(/<div className="([^"]*\babsolute inset-0 z-0)">/g)].map(([, name]) => name);
  for (const [path, count] of [
    ["views/manga/manga-hero.tsx", 1],
    ["views/manga/manga-detail.tsx", 2],
  ]) {
    const names = layers(path);
    assert.equal(names.length, count, path);
    for (const name of names)
      assert.equal(fadesOut(`<main><div id="art" class="${name}"></div></main>`, "#art"), true, path);
  }
});

test("Christmas, its banner and its playlist let the color through", () => {
  used("views/christmas/christmas-view.tsx", "christmas-view");
  used("views/christmas/christmas-festival.tsx", "xf-hero", "xf-hero-art");
  used("views/christmas/christmas-music.tsx", "christmas-playlist");
  used("views/christmas/christmas-home.tsx", "christmas-surface");
  const page =
    '<div class="christmas-surface"></div><main class="christmas-view"><header class="xf-hero"><div class="xf-hero-art"></div><div class="xf-hero-copy"></div></header></main><section class="christmas-playlist"></section>';
  for (const name of ["christmas-surface", "christmas-view", "xf-hero", "christmas-playlist"]) {
    assert.equal(seeThrough(page, `.${name}`), true, name);
    assert.equal(seeThrough(page, `.${name}`, false), false, name);
  }
  assert.equal(fadesOut(page, ".xf-hero-art"), true);
  assert.equal(fadesOut(page, ".xf-hero-copy"), false);
});

test("Spooktober, its loading picture and its playlist let the color through", () => {
  used("views/spooktober/spooktober-view.tsx", "spooktober-world", "spooktober-runtime-status");
  used("views/spooktober/spooktober-loading.tsx", "spooktober-loading-scene");
  used("views/spooktober/spooktober-playlist.tsx", "spooktober-playlist");
  used("views/spooktober/spooktober-home.tsx", "spooktober-surface");
  for (const name of [
    "spooktober-surface",
    "spooktober-world",
    "spooktober-runtime-status",
    "spooktober-loading-scene",
    "spooktober-playlist",
  ]) {
    assert.equal(seeThrough(`<div class="${name}"></div>`, `.${name}`), true, name);
    assert.equal(seeThrough(`<div class="${name}"></div>`, `.${name}`, false), false, name);
  }
});

test("Spooktober's own page, which app styles cannot reach, takes its ground from the app", () => {
  const theme = readFileSync(
    new URL("../scripts/spooktober-native/theme.css", import.meta.url),
    "utf8",
  );
  const { document } = new JSDOM(`<style>${theme}</style>`).window;
  const rules = [...document.styleSheets[0].cssRules];
  const last = (selector, property = "background") =>
    rules
      .filter((rule) => rule.selectorText?.split(/,\s*/).includes(selector))
      .filter((rule) => rule.cssText.includes(`${property}:`))
      .at(-1)?.cssText ?? "";
  // The solid black stays the answer whenever the app says nothing.
  for (const name of [".spook-native-body", "main", ".hero"])
    assert.match(last(name), /background: ?var\(--spook-ground, ?var\(--color-canvas\)\)/, name);
  assert.match(last(".hero::after"), /var\(--spook-ground, ?var\(--color-canvas\)\)/);
  assert.match(last(".cinema-image::after", "mask-image"), /mask-image: ?var\(--spook-fade, ?none\)/);
  const { document: app } = new JSDOM(
    '<div class="harbor-layer-active"><div class="spooktober-world"></div></div>',
  ).window;
  const set = (name) =>
    [...styled.styleSheets[0].cssRules]
      .filter((rule) => rule.style?.getPropertyValue(name))
      .filter((rule) => app.querySelector(".spooktober-world").matches(rule.selectorText));
  assert.equal(set("--spook-ground").length, 0, "Transparency off");
  app.documentElement.toggleAttribute("data-living-color", true);
  assert.equal(set("--spook-ground")[0]?.style.getPropertyValue("--spook-ground"), "transparent");
  assert.equal(set("--spook-note")[0]?.style.getPropertyValue("--spook-note"), "var(--color-ink)");
  assert.match(last(".feature-synopsis", "color"), /color: ?var\(--spook-note, ?var\(--color-ink-muted\)\)/);
  assert.match(set("--spook-fade")[0]?.style.getPropertyValue("--spook-fade"), /linear-gradient/);
});

/** The last matching rule of the app's Studio styles, the way the browser would pick it. */
function winner(markup, selector, property, transparency = true) {
  const { document } = new JSDOM(markup).window;
  document.documentElement.toggleAttribute("data-living-color", transparency);
  document.documentElement.dataset.themeLayout = "studio";
  const element = document.querySelector(selector);
  return [...styled.styleSheets[0].cssRules]
    .filter((rule) => rule.selectorText && element.matches(rule.selectorText))
    .filter((rule) => rule.cssText.includes(`${property}:`))
    .at(-1);
}

test("the tabs that stay in view on a title and on a game share one bar", () => {
  assert.match(read("views/detail.tsx"), /<StickyBar\s[^>]*studio-title-tabs-bar/);
  assert.match(
    read("views/games/studio/game-detail-sections.tsx"),
    /<StickyBar\s[^>]*games-studio-sections/,
  );
  for (const [page, bar] of [
    ["studio-title-page", "studio-title-tabs-bar"],
    ["games-detail", "games-studio-sections"],
  ]) {
    const markup = (stuck) =>
      `<div class="${page}"><div class="studio-sticky-bar ${bar}" ${stuck}></div></div>`;
    assert.match(winner(markup(""), `.${bar}`, "background").cssText, /background: ?transparent/);
    // Off, it keeps the solid black it always had.
    assert.equal(winner(markup("data-stuck"), `.${bar}`, "background", false), undefined);
    const stuck = winner(markup("data-stuck"), `.${bar}`, "background").cssText;
    // Solid, in the page's colors: under the four of them lies the page's own ground, so nothing
    // that passes under it shows.
    for (const n of [1, 2, 3, 4]) assert.match(stuck, new RegExp(`--behind-${n}`));
    assert.match(stuck, /background:[^;]*fixed,\s*var\(--color-canvas\);/);
    assert.match(stuck, /backdrop-filter: none/);
  }
  // The floating panel is a solid box, and its bar with it.
  const panel = '<div class="studio-title-panel"><div class="studio-sticky-bar" data-stuck></div></div>';
  assert.equal(winner(panel, ".studio-sticky-bar", "background"), undefined);
});

test("any color the bar can take keeps its quiet words at 4.5 to 1", () => {
  const muted = luminance([165, 166, 168]);
  for (const color of ["rgb(255 255 255)", "rgb(255 225 77)", "rgb(255 0 0)", "rgb(40 90 255)"]) {
    const bar = luminance(backgroundTone(color).match(/\d+/g).map(Number));
    assert.ok((muted + 0.05) / (bar + 0.05) >= 4.5, color);
  }
});

test("the bar takes its color only once the page slides under it", () => {
  const at = (top, scrolled = 500) => isStuck({ top, scrolled, scrollerTop: 0, stop: 44 });
  assert.equal(at(300), false, "still in its own place");
  assert.equal(at(45), false);
  assert.equal(at(44), true);
  assert.equal(at(44.4), true, "a zoomed screen lands between two pixels");
  // The room a scroller leaves at its own top holds the bar back by as much, as on a game's page.
  assert.equal(isStuck({ top: 88, scrolled: 500, scrollerTop: 0, stop: 44, padding: 44 }), true);
  assert.equal(at(44, 0), false, "a page that has not moved has nothing under the bar");
});

test("Spooktober's half-built page stays out of sight behind its opening scene", () => {
  assert.match(
    read("views/spooktober/spooktober-view.tsx"),
    /const covered = !playlist && \(!ready \|\| failed\)[\s\S]*data-covered=\{covered \|\| undefined\}[\s\S]*\{covered && \(/,
  );
  const world = (covered) => `<div class="spooktober-world" ${covered}></div>`;
  const hidden = winner(world("data-covered"), ".spooktober-world", "opacity");
  assert.equal(hidden?.style.opacity, "0");
  assert.equal(winner(world(""), ".spooktober-world", "opacity"), undefined);
  assert.equal(winner(world("data-covered"), ".spooktober-world", "opacity", false), undefined);
});
