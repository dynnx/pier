// The first page of setup: which language and which picture it opens with, its keys, where the
// word and the pier stand, and when the water stops moving.
import assert from "node:assert/strict";
import test from "node:test";
import {
  findLanguage,
  gridStep,
  dayWordSize,
  nightLayout,
  paceWater,
  rowPlace,
  startLanguage,
  stepLanguage,
  STEADY,
  timeOfDay,
  WELCOME_LANGUAGES,
  type Pace,
} from "../src/lib/first-run/welcome.ts";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { needsWelcome, parseOnboardingFlags, resetFlags } from "../src/lib/onboarding.tsx";

const at = (h: number, m = 0) => new Date(2026, 11, 25, h, m);

test("day is from 7:00 to 19:00 by the computer's clock", () => {
  assert.equal(timeOfDay(at(6, 59)), "night");
  assert.equal(timeOfDay(at(7)), "day");
  assert.equal(timeOfDay(at(18, 59)), "day");
  assert.equal(timeOfDay(at(19)), "night");
  assert.equal(timeOfDay(at(0)), "night");
});

test("all of Pier's languages are on the page, once each", () => {
  assert.deepEqual([...WELCOME_LANGUAGES].sort(), LANGUAGES.map((l) => l.code).sort());
});

test("a new install opens in the computer's language, or English when Pier lacks it", () => {
  const fresh = { saved: "en", picked: false } as const;
  assert.equal(startLanguage({ ...fresh, system: "fr-CA" }), "fr");
  assert.equal(startLanguage({ ...fresh, system: "zh_TW" }), "zh");
  assert.equal(startLanguage({ ...fresh, system: "nl-NL" }), "en");
  assert.equal(startLanguage({ ...fresh, system: undefined }), "en");
});

test("a language someone chose wins over the computer's", () => {
  assert.equal(startLanguage({ saved: "de", picked: false, system: "fr" }), "de");
  // English picked on a French computer, then Pier was closed halfway.
  assert.equal(startLanguage({ saved: "en", picked: true, system: "fr" }), "en");
});

test("setup run again from Settings opens in the language Pier is in", () => {
  const again = resetFlags();
  assert.equal(needsWelcome(again), true);
  assert.equal(startLanguage({ saved: "en", picked: !!again.languagePicked, system: "fr" }), "en");
});

test("nobody who has been through a setup gets it again after an update", () => {
  const saved = (flags: object) => parseOnboardingFlags(JSON.stringify(flags));
  assert.equal(needsWelcome(saved({ onboarded: true, nudges: {} })), false, "Harbor or Pier 1.5");
  assert.equal(needsWelcome(saved({ onboarded: true, nudges: {}, welcome: 2 })), false, "1.6");
  assert.equal(needsWelcome(saved({ onboarded: true, nudges: {}, welcome: 1 })), false);
  // Closed halfway the first time: setup starts here again.
  assert.equal(needsWelcome(saved({ onboarded: false, nudges: {} })), true);
  assert.equal(needsWelcome(parseOnboardingFlags(null)), true);
});

test("the line of languages goes round", () => {
  assert.equal(stepLanguage("en", 1), WELCOME_LANGUAGES[1]);
  assert.equal(stepLanguage("en", -1), WELCOME_LANGUAGES.at(-1));
  assert.equal(stepLanguage(WELCOME_LANGUAGES.at(-1)!, 1), "en");
});

test("typing finds a language by its own or its English name, with or without accents", () => {
  assert.equal(findLanguage("d"), "de");
  assert.equal(findLanguage("esp"), "es");
  assert.equal(findLanguage("turk"), "tr");
  assert.equal(findLanguage("tie"), "vi");
  assert.equal(findLanguage("jap"), "ja");
  assert.equal(findLanguage("рус"), "ru");
  assert.equal(findLanguage("q"), null);
});

test("arrows in the big list stop at its edges and turn round from right to left", () => {
  assert.equal(gridStep(0, "ArrowRight", 4, false), 1);
  assert.equal(gridStep(0, "ArrowLeft", 4, false), 0);
  assert.equal(gridStep(3, "ArrowRight", 4, false), 4);
  assert.equal(gridStep(1, "ArrowDown", 4, false), 5);
  assert.equal(gridStep(13, "ArrowDown", 4, false), 13);
  assert.equal(gridStep(2, "ArrowUp", 4, false), 2);
  assert.equal(gridStep(1, "ArrowRight", 4, true), 0);
  assert.equal(gridStep(1, "End", 4, false), 15);
  assert.equal(gridStep(1, "x", 4, false), null);
});

test("the word fits every window and the pier starts just before it", () => {
  for (const [w, h] of [
    [960, 600],
    [1600, 1000],
    [2560, 1080],
    [3840, 1080],
    [390, 844],
  ])
    for (const wide of [1.6, 2.4, 5, 9]) {
      const l = nightLayout(w, h, wide, false);
      const width = l.font * wide;
      assert.ok(width <= w * 0.81, `${w}x${h} ${wide}`);
      assert.ok(l.pierStart < w / 2 - width / 2);
      assert.ok(l.baseline < l.deck && l.deck < l.horizon);
      assert.ok(l.lamps.every((x) => x > w / 2 + width / 2));
      assert.ok(l.baseline - l.font > 0, "the top of the word is in the window");
    }
  // The numbers of the approved picture, 1600 x 1000.
  const hello = nightLayout(1600, 1000, 540 / 262, false);
  assert.ok(Math.abs(hello.horizon - 425) < 1);
  assert.ok(Math.abs(hello.pierStart - 458) < 2);
  assert.ok(Math.abs(hello.lamps[0] - 1206) < 2);
});

const run = (times: number[]) => times.reduce<Pace>((p, ms) => paceWater(p, ms), STEADY);

test("a smooth computer keeps the full water", () => {
  assert.deepEqual(run([16, 17, 16, 30, 16]), { ...STEADY });
});

test("a slow one gets smaller water, and a still picture when that is not enough", () => {
  assert.equal(run([40, 40]).level, 1);
  assert.equal(run([40, 40, 16, 16, 16]).level, 1);
  assert.equal(run([40, 40, 16, 16, 16]).still, false);
  assert.equal(run([200, 200, 150, 150, 100, 100, 70, 70]).still, true);
});

test("when smaller water does not help, the drawing was not the slow part", () => {
  const p = run([33, 33, 33, 33]);
  assert.equal(p.level, 0);
  assert.equal(p.still, false);
  assert.equal(paceWater(paceWater(p, 90), 90).level, 0);
});

test("the picked language is in the middle of the line, or first", () => {
  assert.equal(rowPlace("en", "en", "center"), 7);
  assert.equal(rowPlace("id", "en", "center"), 6);
  assert.equal(rowPlace("es", "en", "start"), 1);
  for (const align of ["center", "start"] as const)
    assert.equal(new Set(WELCOME_LANGUAGES.map((c) => rowPlace(c, "ja", align))).size, 16);
});

test("by day the longest greeting ends before the pier, and before the boat in a low window", () => {
  // Hello in Japanese is five letters wide. The pier's near corner is 0.551 heights from the edge, the boat 0.655.
  for (const [w, h] of [
    [960, 600],
    [1280, 720],
    [1600, 1000],
  ])
    assert.ok(50 + 5 * dayWordSize(w, h, 5) <= w - (h < 960 ? 0.655 : 0.551) * h - 56, `${w} x ${h}`);
});
