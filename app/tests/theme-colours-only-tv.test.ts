// The rule of the computer version, on the TV: a theme changes the colours, nothing else.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { pinGoogleTv } from "./helpers/google-tv-platform.ts";

pinGoogleTv();
const { activePreset, DEFAULT_THEME, getThemeById, THEME_PRESETS } =
  await import("../src/lib/theme.ts");
const { wearTheme } = await import("../src/lib/theme-background.ts");
const { DEFAULT } = await import("../src/lib/settings/defaults.ts");
const { parseStoredSettings } = await import("../src/lib/settings/load.ts");
const { bpStudioOn } = await import("../src/views/big-picture/studio/use-bp-studio.ts");
const { bpSettingsControls } = await import("../src/views/big-picture/bp-settings-catalog.ts");

const every = Object.keys(THEME_PRESETS) as (typeof DEFAULT_THEME.preset)[];
const wearing = (preset: string, more = {}) =>
  ({ ...DEFAULT_THEME, preset, ...more }) as typeof DEFAULT_THEME;

test("every theme is drawn on the same pages; Pier classic's own come with the switch", () => {
  for (const id of every) assert.equal(bpStudioOn(wearing(id)), true, id);
  assert.equal(bpStudioOn(wearing("cool-grey", { ownLayouts: true })), false);
  assert.equal(bpStudioOn(wearing("nord", { ownLayouts: true })), true);
});

test("a theme of Pier's own brings no typeface; the switch and one's own theme do", () => {
  const own = every.filter((id) => getThemeById(id)?.fontPair);
  assert.ok(own.length > 0);
  for (const id of own) {
    assert.equal(activePreset(wearing(id))?.fontPair, undefined, id);
    assert.equal(activePreset(wearing(id, { ownLayouts: true })), getThemeById(id), id);
  }
});

test("putting a theme on gives the same saved theme as on the computer", () => {
  const classic = wearTheme(DEFAULT_THEME, "cool-grey");
  assert.equal(classic.fontPair, "sentient-switzer");
  assert.equal(wearTheme(classic, "nord").fontPair, "inter");
  assert.equal(wearTheme(classic, "studio").fontPair, "inter");
  const picked = wearing("nord", { fontPair: "sentient-switzer" });
  assert.equal(wearTheme(picked, "studio").fontPair, "sentient-switzer");
  assert.match(
    readFileSync(
      new URL("../src/views/big-picture/bp-settings-commit.ts", import.meta.url),
      "utf8",
    ),
    /update\(\{ theme: wearTheme\(theme, value as ActiveThemeId\) \}\)/,
  );
});

test("the switch is offered where it does something, and is saved as on the computer", () => {
  const shown = (theme: typeof DEFAULT_THEME) =>
    bpSettingsControls(
      "appearance",
      { ...DEFAULT, theme },
      (key) => key,
      0,
      true,
      bpStudioOn(theme),
    ).find((one) => one.id === "ownLayouts") as { value?: string } | undefined;
  assert.equal(shown(DEFAULT_THEME), undefined);
  assert.equal(shown(wearing("cool-grey"))?.value, "off");
  assert.equal(shown(wearing("cool-grey", { ownLayouts: true }))?.value, "on");
  const saved = JSON.stringify({
    _studioDefaultV1: true,
    theme: wearing("cool-grey", { ownLayouts: true }),
  });
  assert.equal(parseStoredSettings(saved).settings.theme.ownLayouts, true);
});
