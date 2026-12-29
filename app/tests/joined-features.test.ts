import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FINISHED_ROW, MOOD_MORE_ROW, MOOD_ROW } from "../src/lib/home-defaults.ts";
import { ROW_KEYS } from "../src/lib/setup-share/allowed.ts";
import { placeOf } from "../src/lib/subling/met-now.ts";
import type { PlayerSrc } from "../src/lib/view.tsx";

// What only shows once features that were built apart are in one app.

test("a shared setup keeps the rows for finished titles and the time of day", () => {
  for (const key of [FINISHED_ROW, MOOD_ROW, MOOD_MORE_ROW]) assert.ok(ROW_KEYS.has(key), key);
});

test("a channel that counts nothing as watched leaves no words behind", () => {
  const src = (count: boolean) =>
    ({
      url: "file:///a.mkv",
      title: "A",
      meta: { id: "tt0000001", type: "movie", name: "A" },
      ownChannel: { channel: "c", name: "Mine", slot: 1, count },
    }) as unknown as PlayerSrc;
  assert.equal(placeOf(src(false)), null);
  assert.ok(placeOf(src(true)));
});

test("no recap card over a channel of one's own", () => {
  const player = readFileSync(new URL("../src/views/player.tsx", import.meta.url), "utf8");
  const card = player.slice(player.indexOf("<RecapOffer"));
  assert.match(card.slice(0, card.indexOf("/>")), /!!src\.ownChannel/);
});

test("looking at a moment saves no place, whichever part of the player saves", () => {
  const read = (file: string) =>
    readFileSync(new URL(`../src/views/player${file}`, import.meta.url), "utf8");
  const media = read("/hooks/use-player-media.ts");
  // Whatever is told what may be recorded also has to be told what may be saved.
  const savers = [
    ...media.matchAll(/ {2}(use\w+)\(([^;]*?\b(?:recordedSrc|trackerSrc)\b[^;]*)\);/g),
  ];
  assert.ok(savers.length >= 9, String(savers.length));
  for (const [, name, given] of savers) {
    assert.match(given, /\bsavedSnap\b/, name);
    assert.doesNotMatch(given, /\bsnap,|\bsnap\)|\bsnap \}/, name);
  }
  const player = read(".tsx");
  for (const name of ["usePlayerExit", "useDebridStop"]) {
    const at = player.indexOf(`= ${name}({`);
    assert.ok(at > 0, name);
    assert.match(
      player.slice(at, player.indexOf("});", at)),
      /lookingBack: savedSnap !== snap/,
      name,
    );
  }
  assert.match(read("/hooks/use-debrid-stop.ts"), /!lookingBack\) \{\s+const who/);
});
