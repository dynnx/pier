import assert from "node:assert/strict";
import test from "node:test";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";

// Both questions can cost ticks, so nobody should have to read them in another language.
const WORDS = [
  "Unwatch the whole show?",
  "This marks every episode of {show} as unwatched.",
  "It also removes these episodes from your Simkl history.",
  "Unwatch this movie?",
  'Simkl has no separate unwatched state. Unwatching "{title}" removes it from your Simkl library and watch history.',
  "Unwatch everywhere",
  "Mark as unwatched",
  "common.cancel",
];

test("the unwatch questions are translated in every language", async () => {
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const words = (await import(`../src/lib/i18n/locales/${code}.ts`)).default;
    for (const key of WORDS) {
      assert.ok(words[key] && words[key] !== key, `${code}: ${key}`);
      for (const [slot] of key.matchAll(/\{\w+\}/g))
        assert.ok(words[key].includes(slot), `${code}: ${slot}`);
    }
  }
});
