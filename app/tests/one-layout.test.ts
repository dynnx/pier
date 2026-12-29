import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  activeLayout,
  activePreset,
  aeroDock,
  applyTheme,
  DEFAULT_THEME,
  drawnPreset,
  FONT_PAIRS,
  getThemeById,
  getTrayThemes,
  marksOwnLayout,
  posterCorner,
  studioTopStyle,
} from "../src/lib/theme.ts";
import { readableInks } from "../src/lib/theme-contrast.ts";
import { wearTheme } from "../src/lib/theme-background.ts";
import { pinGoogleTv } from "./helpers/google-tv-platform.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const wearing = (preset: string, more = {}) => ({
  ...DEFAULT_THEME,
  preset: preset as never,
  ...more,
});
const everyTheme = getTrayThemes().map(({ id }) => id);

test("every theme Pier has draws the same layout, Pier classic too", () => {
  assert.ok(everyTheme.includes("cool-grey") && everyTheme.includes("studio-aero"));
  for (const id of [...everyTheme, "custom"]) {
    assert.equal(activeLayout(wearing(id)), "studio", id);
    const top = wearing(id, { menuPosition: "top" });
    assert.equal(studioTopStyle(top), "icons", id);
    // The older top menu is a choice of its own, and is still there for every theme.
    assert.equal(activeLayout({ ...top, topBarStyle: "full" }), "topdock", id);
    assert.equal(aeroDock(wearing(id)), false, id);
    assert.equal(posterCorner(12, wearing(id)), 6, id);
    assert.equal(posterCorner(20, wearing(id)), 20, `${id} keeps a corner somebody picked`);
  }
});

test("the switch in Settings still gives every theme its own layout back", () => {
  const own = (id: string) => wearing(id, { ownLayouts: true });
  assert.equal(activeLayout(own("cool-grey")), "sidebar");
  assert.equal(activeLayout(own("nord")), "nord");
  assert.equal(aeroDock(own("studio-aero")), true);
  assert.equal(aeroDock(own("studio")), false);
  assert.equal(posterCorner(12, own("nord")), 12);
});

test("an own or synced theme that carries an old layout only recolours, and loses nothing", () => {
  const made = { ...getThemeById("nord")!, id: "user:a" as never };
  for (const layout of ["nord", "sidebar", "topdock", "royal", undefined] as const) {
    const saved = { ...made, layout };
    const drawn = drawnPreset(saved, undefined);
    assert.equal(drawn.layout, "studio", String(layout));
    assert.deepEqual(drawn.tokens, made.tokens);
    assert.equal(saved.layout, layout);
    if (layout) assert.equal(drawnPreset(saved, true), saved);
  }
  // A layout picked in Theme Studio, and code written around one, are the person's own choice.
  for (const kept of [
    { ...made, layout: "topdock" as const, ownLayout: true },
    { ...made, layout: "sidebar" as const, css: "main{}" },
  ])
    assert.equal(drawnPreset(kept, undefined), kept);
});

test("a theme of Pier's own changes no typeface; one's own theme, a picked font and the switch do", () => {
  const own = everyTheme.map((id) => getThemeById(id)!).filter((theme) => theme.fontPair);
  assert.ok(own.length >= 10, String(own.length));
  for (const { id, fontPair } of own) {
    assert.equal(activePreset(wearing(id))?.fontPair, undefined, id);
    assert.equal(activePreset(wearing(id, { ownLayouts: true }))?.fontPair, fontPair, id);
  }
  const style = new Map<string, string>();
  const root = {
    dataset: {},
    toggleAttribute() {},
    style: {
      setProperty: (k: string, v: string) => void style.set(k, v),
      removeProperty: (k: string) => void style.delete(k),
    },
  };
  const before = globalThis.document;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { documentElement: root },
  });
  try {
    const sans = (theme: ReturnType<typeof wearing>) => (
      applyTheme(theme),
      style.get("--font-sans")
    );
    for (const { id } of own) assert.equal(sans(wearing(id)), FONT_PAIRS.inter.sans, id);
    assert.equal(
      sans(wearing("noir", { fontPair: "plex" })),
      FONT_PAIRS.plex.sans,
      "a picked one stays",
    );
    assert.match(sans(wearing("noir", { customFontId: "mine" }))!, /^"harbor-font-mine"/);
    assert.equal(sans(wearTheme(DEFAULT_THEME, "cool-grey")), FONT_PAIRS["sentient-switzer"].sans);
  } finally {
    Object.defineProperty(globalThis, "document", { configurable: true, value: before });
  }
  const made = {
    ...getThemeById("noir")!,
    id: "user:a" as never,
    layout: "studio" as const,
    fontPair: "plex" as const,
  };
  assert.equal(drawnPreset(made, undefined).fontPair, "plex");
});

test("Theme Studio marks a layout somebody picked, so it stays", () => {
  assert.match(
    read("src/views/settings/theme-panel/theme-studio.tsx"),
    /pickedLayout \? \{ ownLayout: true \} : \{\}/,
  );
});

test("a copy of a theme whose layout was picked keeps that layout, with the switch on too", () => {
  const marked = { layout: "topdock" as const, marked: true };
  const inherited = { layout: "topdock" as const, marked: false };
  assert.equal(marksOwnLayout("topdock", marked, true), true);
  assert.equal(marksOwnLayout("topdock", inherited, true), false);
  assert.equal(marksOwnLayout("rail", inherited, true), true);
  assert.equal(marksOwnLayout("topdock", inherited, undefined), true);
  assert.equal(marksOwnLayout("studio", marked, true), false);
});

test("a typeface somebody picked comes through a visit to Studio", () => {
  const nord = wearing("nord", { fontPair: "sentient-switzer" });
  for (const id of ["studio", "studio-grey"] as const)
    assert.equal(wearTheme(nord, id).fontPair, "sentient-switzer", id);
  assert.equal(wearTheme(wearTheme(nord, "studio"), "forest").fontPair, "sentient-switzer");
});

test("Pier classic brings its own typeface and takes it along again when it goes", () => {
  const classic = wearTheme(DEFAULT_THEME, "cool-grey");
  assert.equal(classic.preset, "cool-grey");
  assert.equal(classic.fontPair, "sentient-switzer");
  assert.equal(wearTheme(classic, "studio").fontPair, "inter");
  assert.equal(wearTheme(classic, "nord").fontPair, "inter");
  // A typeface somebody picked is left alone.
  const picked = { ...DEFAULT_THEME, fontPair: "general-sans" as const };
  assert.equal(wearTheme(picked, "cool-grey").fontPair, "general-sans");
  assert.equal(wearTheme({ ...picked, preset: "cool-grey" }, "nord").fontPair, "general-sans");
  assert.equal(
    wearTheme(wearing("nord", { fontPair: "sentient-switzer" }), "forest").fontPair,
    "sentient-switzer",
  );
  assert.equal(wearTheme({ ...DEFAULT_THEME, menuPosition: "top" }, "nord").menuPosition, "top");
});

test("small text can be read in every theme, and a theme that was fine is left alone", () => {
  assert.deepEqual(readableInks(getThemeById("nord")!.tokens), {});
  assert.deepEqual(readableInks(getThemeById("studio")!.tokens), {});
  const fixed = readableInks(getThemeById("kawaii")!.tokens);
  assert.match(fixed["--color-ink-subtle"], /^color-mix\(in srgb, #7d5c4e \d+%, #c3a89c\)$/);
  // Black on white has nothing to fix; grey on nearly the same grey goes all the way to the text.
  const page = { "--color-canvas": "#fff", "--color-ink": "#000", "--color-ink-muted": "#444" };
  assert.deepEqual(readableInks({ ...page, "--color-ink-subtle": "#777" }), {});
  assert.match(
    readableInks({ ...page, "--color-ink": "#aaa", "--color-ink-subtle": "#eee" })[
      "--color-ink-subtle"
    ],
    / 100%,/,
  );
  assert.deepEqual(readableInks({ ...page, "--color-ink": "red" }), {});
});

// Last in the file: from here on this file runs as the Google TV app.
test("on Google TV the layout behind a theme is not swapped, only its typeface goes", () => {
  pinGoogleTv();
  assert.equal(activeLayout(wearing("cool-grey")), "sidebar");
  assert.equal(activeLayout(wearing("nord")), "nord");
  assert.equal(activePreset(wearing("nord")), getThemeById("nord"));
  assert.equal(aeroDock(wearing("studio-aero")), true);
  assert.equal(posterCorner(12, wearing("studio")), 6);
  assert.equal(posterCorner(12, wearing("nord")), 12);
});
