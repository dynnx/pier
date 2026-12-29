import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("nothing starts to play while the TV shows its home screen or another app (BUG 365)", () => {
  // A look at the source only: the Kotlin part needs a build and a TV.
  const read = (file: string) =>
    readFileSync(new URL(`../android-tv/java/${file}`, import.meta.url), "utf8");
  const player = read("HarborPlayer.kt");
  assert.match(player, /playWhenReady = activity\.onScreen && m\.optBoolean\("play", false\)/);
  assert.match(player, /if \(activity\.onScreen\) it\.play\(\)/);
  assert.equal(player.match(/\bplay\(\)/g)?.length, 1);
  const activity = read("MainActivity.kt");
  assert.match(activity, /fun onStart\(\) \{\s+super\.onStart\(\)\s+onScreen = true/);
  assert.match(activity, /fun onStop\(\) \{\s+onScreen = false\s+player\?\.pause\(\)/);
});
