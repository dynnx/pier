import assert from "node:assert/strict";
import test from "node:test";
import {
  artColors,
  backgroundTone,
  colorsAsArt,
  luminance,
  MAX_LUMINANCE,
} from "../src/lib/living-color.ts";
import { SEASON_COLORS, seasonOf, shownSeason } from "../src/lib/season.ts";
import { parseStoredSettings } from "../src/lib/settings/load.ts";

const rgb = (color: string) => color.match(/\d+/g)!.map(Number);

test("every background color stays dark enough for the quietest text", () => {
  const subtle = luminance([0x90, 0x94, 0xa0]);
  for (const color of [
    "rgb(255 255 255)",
    "rgb(255 0 0)",
    "rgb(20 60 255)",
    "rgb(0 255 90)",
    "rgb(255 220 0)",
    "rgb(9 9 12)",
    ...Object.values(SEASON_COLORS).flat(),
  ]) {
    const light = luminance(rgb(backgroundTone(color)!));
    assert.ok(light <= MAX_LUMINANCE, `${color} ${light}`);
    assert.ok((subtle + 0.05) / (light + 0.05) >= 4.5, color);
  }
  assert.equal(backgroundTone("rgb(0 0 0)"), null);
});

test("seasons follow the calendar unless one is picked or they are off", () => {
  for (const [day, season] of [
    [new Date(2026, 11, 19), "winter"],
    [new Date(2027, 0, 6), "winter"],
    [new Date(2027, 0, 7), null],
    [new Date(2027, 5, 20), null],
    [new Date(2027, 5, 21), "summer"],
    [new Date(2027, 7, 31), "summer"],
    [new Date(2027, 9, 31), "halloween"],
    [new Date(2027, 10, 1), null],
  ] as const) {
    assert.equal(seasonOf(day), season, day.toString());
  }
  const day = new Date(2027, 3, 1);
  const stored = (raw: object) =>
    parseStoredSettings(JSON.stringify({ festiveSnow: true, _seasonalOptInV1: true, ...raw }))
      .settings;
  assert.equal(shownSeason(stored({}), day), null);
  assert.equal(shownSeason(stored({ seasonPick: "halloween" }), day), "halloween");
  assert.equal(shownSeason(stored({ seasonPick: "nonsense" }), new Date(2026, 11, 2)), "winter");
  // Someone who turned the snow off before this choice existed keeps it off.
  assert.equal(shownSeason(stored({ festiveSnow: false }), new Date(2026, 11, 2)), null);
  // Transparency is off by default, and switched off once on installs that had the old default.
  assert.equal(stored({}).livingColor, false);
  assert.equal(stored({ livingColor: true }).livingColor, false);
  assert.equal(stored({ livingColor: false, _transparencyOptInV1: true }).livingColor, false);
  // Turned on after that, it stays on.
  assert.equal(stored({ livingColor: true, _transparencyOffV1: true }).livingColor, true);
  assert.equal(
    parseStoredSettings(JSON.stringify(stored({ livingColor: true, _transparencyOffV1: true })))
      .settings.livingColor,
    true,
  );
});

test("a page may lend its own colors instead of a picture, corner by corner", () => {
  const art = colorsAsArt("#007a33", "#552583");
  assert.deepEqual(artColors(art), ["rgb(0 122 51)", "rgb(85 37 131)"]);
  assert.ok(artColors(art)!.every((color) => backgroundTone(color)));
  assert.equal(artColors("https://example.invalid/a.jpg"), null);
  assert.equal(artColors(undefined), null);
});
