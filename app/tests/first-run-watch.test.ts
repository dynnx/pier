// "How do you want to watch?": which languages and which guess.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FILM_ORDER } from "../src/lib/first-run/films.ts";
import { savedLearning } from "../src/lib/first-run/learning.ts";
import { guessLearning, languagesToLearn, learnedElsewhere } from "../src/lib/first-run/watch.ts";
import { SUBLING_TV_DEFAULTS } from "../src/lib/subling/tv/config.ts";

const LOCALES = "en es fr de pt it pl tr ru ar hi ja zh ko vi id".split(" ");
const learns = (learning: string, on = true) => ({ ...SUBLING_TV_DEFAULTS, on, learning });

test("Pier's own language is never one to learn, whatever was learned before", () => {
  for (const ui of LOCALES) {
    assert.ok(!languagesToLearn(ui).includes(ui as never), ui);
    for (const was of [learns("ja"), learns(ui), learns("ja", false), learns("nl")])
      assert.notEqual(guessLearning(ui, was), ui);
  }
  assert.equal(languagesToLearn("en").length, FILM_ORDER.length - 1);
  assert.equal(languagesToLearn("ru").length, FILM_ORDER.length);
});

test("the guess is the language learned until now, else Japanese", () => {
  assert.equal(guessLearning("en", learns("ko")), "ko");
  assert.equal(guessLearning("en", learns("zh-CN")), "zh");
  assert.equal(guessLearning("en", learns("ko", false)), "ja");
  assert.equal(guessLearning("ja", learns("ja")), "en");
  assert.equal(learnedElsewhere("en", learns("nl")), "nl");
  assert.equal(learnedElsewhere("en", learns("nl", false)), null);
  assert.equal(learnedElsewhere("en", learns("ko")), null);
  assert.equal(learnedElsewhere("ru", learns("ru")), null);
});

test("coming back and choosing again: the language learned before is not lost", () => {
  const before = learns("nl");
  const choice = { native: "en", film: "ja" as const, learning: true, picked: false };
  const list = ["English"];
  // Straight on: nothing about it changes.
  const same = savedLearning({ sublingTv: before, preferredSubLangs: list }, before, choice);
  assert.equal("sublingTv" in same.patch, false);
  // "Just watch", back, and on with the language from before.
  const off = { ...before, on: false };
  const again = savedLearning({ sublingTv: off, preferredSubLangs: list }, before, choice);
  assert.equal(again.patch.sublingTv?.on, true);
  assert.equal(again.patch.sublingTv?.learning, "nl");
  assert.equal(again.pair?.learning, "nl");
  // Japanese, back, and the one from before after all.
  const ja = savedLearning({ sublingTv: learns("ja"), preferredSubLangs: list }, before, choice);
  assert.equal(ja.patch.sublingTv?.learning, "nl");
  // A real pick wins.
  const pick = savedLearning({ sublingTv: before, preferredSubLangs: list }, before, {
    ...choice,
    picked: true,
  });
  assert.equal(pick.patch.sublingTv?.learning, "ja");
});

test("setup is written in all sixteen languages, in both places", () => {
  const lines = [
    "Everything you watch, read and listen to, in one app.",
    "I already use Pier",
    "Just start",
    "What are you into?",
    "Each one gets its place in the menu.",
    "How do you watch?",
    "Pick a few you like",
    "Where the menu goes, and the colors.",
    "Bring your things",
    "How old are they?",
    "Open Pier",
  ];
  for (const line of lines) {
    const seen = new Set<string>();
    for (const l of LOCALES) {
      const app = readFileSync(
        new URL(`../src/lib/i18n/locales/${l}/first-run.ts`, import.meta.url),
        "utf8",
      );
      const shared = JSON.parse(readFileSync(new URL(`../i18n/${l}.json`, import.meta.url), "utf8"));
      const text = shared[line];
      assert.ok(text && app.includes(`${JSON.stringify(line)}: ${JSON.stringify(text)}`), `${l}: ${line}`);
      if (line.includes("{n}")) assert.ok(text.includes("{n}"), l);
      seen.add(text);
    }
    assert.equal(seen.size, 16, line);
  }
});
