import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { PROFILES_KEY } from "../src/lib/settings/profile-store.ts";

// BUG 373: everyone on this device shared one year in review.
const year = await import("../src/lib/year-in-review");
type Playback = Parameters<typeof year.noteYearWatch>[0];

const SHARED = year.SHARED_KEY;
const MIN = 60_000;
const people = (activeId: string) =>
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ activeId, profiles: [{ id: "ann", isPrimary: true }, { id: "bo" }] }),
  );
let session = 0;
function watch(profileId: string, id: string) {
  const play = {
    id: `s${++session}`,
    actor: { profileId },
    src: { meta: { id, name: id, type: "movie" } },
  };
  year.noteYearWatch({ ...play, positionMs: MIN } as Playback);
  year.noteYearWatch({ ...play, positionMs: 3 * MIN } as Playback);
}
const saved = () =>
  Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      .filter((k) => k.startsWith(SHARED))
      .map((k) => [
        k,
        Object.values(JSON.parse(localStorage.getItem(k)!))
          .flatMap((d) => Object.keys(d as object))
          .sort(),
      ]),
  );
test.beforeEach(() => localStorage.clear());

test("each profile counts only what it watched itself", () => {
  people("ann");
  watch("ann", "a");
  people("bo");
  watch("bo", "b");
  assert.deepEqual(saved(), { [`${SHARED}.ann`]: ["a"], [`${SHARED}.bo`]: ["b"] });
});

test("the log everybody shared goes to the first profile, whole", () => {
  localStorage.setItem(
    SHARED,
    JSON.stringify({ "2026-01-01": { old: { name: "Old", type: "movie", ms: 5 } } }),
  );
  people("bo");
  watch("bo", "b");
  assert.deepEqual(saved(), { [SHARED]: ["old"], [`${SHARED}.bo`]: ["b"] });
  people("ann");
  watch("ann", "a");
  assert.deepEqual(saved(), { [`${SHARED}.ann`]: ["a", "old"], [`${SHARED}.bo`]: ["b"] });
});

test("clearing takes only the log of the profile in use", () => {
  localStorage.setItem(
    SHARED,
    JSON.stringify({ "2026-01-01": { old: { name: "Old", type: "movie", ms: 5 } } }),
  );
  people("bo");
  watch("bo", "b");
  year.clearYearLog();
  assert.deepEqual(saved(), { [SHARED]: ["old"] });
  people("ann");
  year.clearYearLog();
  assert.deepEqual(saved(), {});
});

test("a full storage loses nothing of the shared log", () => {
  const old = JSON.stringify({ "2026-01-01": { old: { name: "Old", type: "movie", ms: 5 } } });
  localStorage.setItem(SHARED, old);
  people("ann");
  const set = localStorage.setItem;
  localStorage.setItem = () => {
    throw new Error("full");
  };
  try {
    watch("ann", "a");
  } finally {
    localStorage.setItem = set;
  }
  assert.equal(localStorage.getItem(SHARED), old);
});
