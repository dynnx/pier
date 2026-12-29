// "Full hero banner" has a setting of its own in the Studio look: the old one did nothing there for long, so it may not count.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import { LAYOUT } from "../src/lib/setup-share/allowed.ts";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("it is off for everybody at first", () => assert.equal(DEFAULT.heroFullStudio, false));

test("it is synced and shared next to the old one", () => {
  assert.match(read("lib/cloud/settings-lines.ts"), /heroFull heroFullStudio /);
  assert.ok("heroFullStudio" in LAYOUT);
});

test("the row in Settings and the picture of a setup use the one of the look that is on", () => {
  const row = read("views/settings/library-panel/home-tab.tsx");
  assert.match(row, /value=\{studio \? settings\.heroFullStudio : settings\.heroFull\}/);
  assert.match(row, /update\(studio \? \{ heroFullStudio: v \} : \{ heroFull: v \}\)/);
  assert.doesNotMatch(read("views/home/studio/studio-hero.tsx"), /settings\.heroFull\b/);
  assert.equal(read("components/setup-share/setup-picture.tsx").match(/settings\.heroFull\b/g)?.length, 1);
});
