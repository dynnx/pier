import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { coverScore } from "../src/lib/sports/hide-scores.ts";
import { withLatest } from "../src/views/big-picture/sports/use-bp-sports-event.ts";
import { matchIsOn } from "../src/views/sports/use-match-detail.ts";

const side = (id: string, score: string) => ({
  id,
  name: `Team ${id}`,
  abbr: id,
  logo: `${id}.png`,
  score,
  winner: false,
});
const game: any = {
  id: "g",
  league: "NBA",
  state: "pre",
  detail: "7:00 PM",
  startMs: 1_000,
  home: side("1", ""),
  away: side("2", ""),
  broadcasts: ["ESPN"],
};
const heard: any = {
  ...game,
  state: "in",
  detail: "Q2 4:10",
  broadcasts: undefined,
  home: { ...side("1", "41"), logo: "" },
  away: { ...side("2", "38"), logo: "" },
};

test("an open game shows the score, clock and state heard since (BUG 362)", () => {
  const now = withLatest(game, heard);
  assert.deepEqual(
    [now.state, now.detail, now.home.score, now.away.score],
    ["in", "Q2 4:10", "41", "38"],
  );
  assert.deepEqual([now.home.logo, now.broadcasts], ["1.png", ["ESPN"]]);
  // The other way round in the details: each side keeps its own.
  const turned = withLatest(game, { ...heard, home: heard.away, away: heard.home });
  assert.equal(turned.home.score, "41");
  assert.equal(withLatest(game, null), game);
});

test("an older answer changes nothing, and a covered score stays covered", () => {
  const over: any = {
    ...game,
    state: "post",
    detail: "Final",
    home: side("1", "99"),
    away: side("2", "90"),
  };
  assert.equal(withLatest(over, heard), over);
  const covered = coverScore(over);
  assert.equal(withLatest(covered, { ...heard, state: "post" }), covered);
});

test("a game is asked about again from its start until its end", () => {
  assert.equal(matchIsOn(game, null, 500), false);
  assert.equal(matchIsOn(game, null, 2_000), true);
  assert.equal(matchIsOn({ ...game, dateOnly: "2026-12-22" }, null, 2_000), false);
  assert.equal(matchIsOn(game, null, 1_000 + 7 * 3_600_000), false);
  assert.equal(matchIsOn(game, heard, 1_000 + 7 * 3_600_000), true);
  assert.equal(matchIsOn({ ...game, state: "in" }, { ...heard, state: "post" }, 2_000), false);
});

test("the page draws the newest game", () => {
  const hero = readFileSync(
    new URL("../src/views/big-picture/sports/bp-sports-event-hero.tsx", import.meta.url),
    "utf8",
  );
  assert.match(hero, /const \{ now: game,/);
});
