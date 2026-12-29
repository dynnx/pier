import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { tvMessagePlace } from "@/lib/tv-message-place";
import { underNowLabel } from "@/views/live/studio/studio-guide";

const screen = { height: 1080, barBottom: 100, hintTop: 1010, playing: false, noteBottom: null };

test("in the TV view a card goes under the top bar and a message above the key hints", () => {
  const { top, bottom } = tvMessagePlace(screen);
  assert.ok(top! > 100 && top! < 140);
  assert.ok(1080 - bottom! < 1010 && 1080 - bottom! > 970);
});

test("without a bar or hints nothing is moved", () => {
  assert.deepEqual(tvMessagePlace({ ...screen, barBottom: null, hintTop: null }), {
    top: null,
    bottom: null,
    filmTop: null,
  });
});

test("over a film the message is at the top, level with the card, and under a note of the player", () => {
  const free = tvMessagePlace({ ...screen, playing: true });
  assert.deepEqual(free, { top: null, bottom: null, filmTop: 54 });
  const under = tvMessagePlace({ ...screen, playing: true, noteBottom: 74 });
  assert.ok(under.filmTop! > 74 && under.filmTop! < 110);
});

test("the message and the card both take their place from here", () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
  assert.match(read("../src/components/lists/list-toast.tsx"), /useTvMessagePlace\(/);
  assert.match(read("../src/views/big-picture/sports/bp-sports-alerts.tsx"), /useTvMessagePlace\(/);
});

test("the hour label the current time touches gives way, the others stay", () => {
  assert.equal(underNowLabel(306, "6:00 PM", 285, "5:57 PM"), true);
  assert.equal(underNowLabel(6, "5:30 PM", 285, "5:57 PM"), false);
  assert.equal(underNowLabel(606, "6:30 PM", 285, "5:57 PM"), false);
  assert.equal(underNowLabel(306, "18:00", 340, "18:05"), true);
});

test("the player's volume and speed notes are the ones a message stays under", () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
  assert.match(read("../src/lib/tv-message-place.ts"), /\[data-player-note\]/);
  for (const note of ["volume", "speed"])
    assert.equal(
      read(`../src/components/player/${note}-indicator.tsx`).match(/data-player-note/g)?.length,
      2,
    );
});
