import assert from "node:assert/strict";
import test from "node:test";
import { guideGoesToNow } from "../src/views/big-picture/bp-guide-geometry.ts";

const MIN = 60_000;
const at = {
  now: 100 * MIN,
  viewStart: 40 * MIN,
  visibleMs: 210 * MIN,
  following: true,
  awayMs: null as number | null,
  idleMs: 10 * MIN,
};

test("the TV guide goes back to now by itself, and never away from somebody (BUG 363)", () => {
  assert.equal(guideGoesToNow(at), false);
  const later = { ...at, now: 260 * MIN };
  assert.equal(guideGoesToNow(later), true);
  assert.equal(guideGoesToNow({ ...later, idleMs: 5_000 }), false);
  // Somebody looks at tomorrow.
  assert.equal(guideGoesToNow({ ...later, following: false }), false);
  assert.equal(guideGoesToNow({ ...later, following: false, awayMs: 5 * MIN }), false);
  // After a film.
  assert.equal(guideGoesToNow({ ...at, awayMs: 5 * MIN }), false);
  assert.equal(guideGoesToNow({ ...later, awayMs: 5 * MIN, idleMs: 0 }), true);
  assert.equal(guideGoesToNow({ ...at, following: false, awayMs: 120 * MIN }), true);
});
