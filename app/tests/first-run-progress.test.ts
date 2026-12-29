// Setup closed halfway goes on where it was, and only a setup that never ended does.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const { keepProgress, readProgress } = await import("../src/lib/first-run/progress.ts");
const { needsWelcome, parseOnboardingFlags, resetFlags } = await import("../src/lib/onboarding.tsx");
const { SUBLING_TV_DEFAULTS } = await import("../src/lib/subling/tv/config.ts");

const at4 = {
  flow: 3 as const,
  at: 4,
  seen: 5,
  film: "ko" as const,
  picked: true,
  learning: true,
  answered: true,
  before: SUBLING_TV_DEFAULTS,
  without: true,
  picks: [{ id: "tt1", type: "series" as const, name: "One", poster: "p", description: "long" }],
  voted: [],
  extras: { live: "pl-1", list: true },
};

test("what is stored comes back, without the weight of a whole title", () => {
  const back = readProgress(JSON.parse(JSON.stringify(keepProgress(at4))))!;
  assert.equal(back.at, 4);
  assert.equal(back.seen, 5);
  assert.equal(back.film, "ko");
  assert.equal(back.extras.live, "pl-1");
  assert.equal(back.picks[0].name, "One");
  assert.equal("description" in back.picks[0], false);
});

test("nonsense starts at the beginning, and never past the last step", () => {
  for (const raw of [null, undefined, 3, "x", {}, { at: 2 }, { ...at4, film: "xx" }, { ...at4, before: 1 }])
    assert.equal(readProgress(raw), null);
  assert.equal(readProgress({ ...at4, at: 99, seen: 99 })!.at, 6);
  assert.equal(readProgress({ ...at4, at: 5, seen: 2 })!.at, 2);
  assert.deepEqual(readProgress({ ...at4, picks: [null, { id: 1 }], extras: null })!.picks, []);
});

test("somebody who already uses Pier still never gets setup", () => {
  assert.equal(needsWelcome(parseOnboardingFlags('{"onboarded":true,"nudges":{}}')), false);
  assert.equal(needsWelcome(parseOnboardingFlags('{"onboarded":false,"welcome":2}')), false);
  assert.equal(resetFlags().setup, undefined);
});

test("a setup the version before left halfway goes on at the same question in the new order", () => {
  // Then: opening, watching, signing in, Home, taste, extras, ready.
  const { flow: _flow, ...old } = at4;
  const now = (at: number, seen = at) => {
    const back = readProgress({ ...old, at, seen })!;
    return [back.at, back.seen];
  };
  assert.deepEqual(now(1), [2, 2]);
  assert.deepEqual(now(2), [6, 6]);
  assert.deepEqual(now(3), [6, 6]);
  assert.deepEqual(now(4), [4, 6]);
  assert.deepEqual(now(5), [6, 6]);
  assert.deepEqual(now(6), [6, 6]);
  assert.deepEqual(now(0, 3), [0, 6]);
  const back = readProgress(old)!;
  assert.equal(back.flow, 3);
  assert.equal(back.into, undefined, "that question was never asked, so nothing is hidden for it");
  assert.equal(back.learning, true);
  assert.equal(back.picks.length, 1);
  assert.equal(back.extras.live, "pl-1");
});

test("what somebody is into is kept, and only that", () => {
  assert.deepEqual(readProgress({ ...at4, into: ["anime", "games", 3, "x"] })!.into, ["anime", "games"]);
  assert.deepEqual(readProgress({ ...at4, into: [] })!.into, []);
  assert.equal(readProgress({ ...at4, into: "anime" })!.into, undefined);
});
