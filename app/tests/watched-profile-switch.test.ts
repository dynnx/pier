import assert from "node:assert/strict";
import test from "node:test";

const stored = new Map<string, string>();
globalThis.localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, String(value)),
  removeItem: (key: string) => void stored.delete(key),
} as Storage;

const movies = await import("../src/lib/movie-watched");
const flags = await import("../src/lib/watched-flag");

const open = (profile: string) =>
  stored.set(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: profile, profiles: [{ id: "a" }, { id: "b" }] }),
  );

const stores = [
  ["film", movies.setMovieWatchedLocal, movies.isMovieWatchedLocal],
  ["acknowledged film", movies.setMovieWatchedLocalAcknowledged, movies.isMovieWatchedLocal],
  ["title", flags.setWatchedFlag, flags.isWatchedFlagged],
  ["acknowledged title", flags.setWatchedFlagAcknowledged, flags.isWatchedFlagged],
] as const;

for (const [index, [name, set, has]] of stores.entries())
  test(`the first ${name} marked after a switch does not bring the other profile's along`, () => {
    const [theirs, mine] = [`tt1${index}`, `tt2${index}`];
    open("a");
    set(theirs, true);
    open("b");
    set(mine, true);
    assert.equal(has(mine), true);
    assert.equal(has(theirs), false);
    open("a");
    assert.equal(has(theirs), true);
    assert.equal(has(mine), false);
  });
