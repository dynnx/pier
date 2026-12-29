import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// Two browsers on one Pier Server share one watchlist, and each has its own memory of the sync.
const list = await import("../src/lib/watchlist");
const { look, merge, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");

const ME = "p1";
const NOW = Date.now();
const KEY = "watchlist|tt1";
const lines = syncLines({
  watchlist: list.readLocalEntries,
  setWatchlist: list.placeSyncedWatchlist,
  takenOff: takenOffHere(() => ME),
} as never).filter(({ key }) => key === "watchlist|");
const v = { type: "movie", name: "One", poster: "" };
const here = () => list.readLocalEntries().map(({ id }) => id);
/** A browser that has looked before and doesn't know the film. */
const browser = () => {
  const book = readBook(null, NOW);
  look(book, lines, NOW - 90_000);
  return book;
};

test.beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ME, profiles: [{ id: ME, isPrimary: true }] }),
  );
});

test("taken off on the device before two browsers heard of the film: it stays off", () => {
  const a = browser();
  const b = browser();
  // Added on the device and told to the others; taken off there at NOW - 10 000, not yet told.
  merge(a, lines, { [KEY]: { at: NOW - 60_000, v } }, NOW);
  assert.deepEqual(here(), ["tt1"]);
  look(b, lines, NOW);
  assert.equal(b.items[KEY].at, NOW - 60_000);
  for (const book of [a, b]) merge(book, lines, { [KEY]: { at: NOW - 10_000, v: null } }, NOW);
  look(a, lines, NOW + 1000);
  look(b, lines, NOW + 1000);
  assert.deepEqual(here(), []);
  assert.deepEqual([a.items[KEY].v, b.items[KEY].v], [null, null]);
});

test("the place in the list on screen still comes from when it got here", () => {
  const before = Date.now();
  merge(browser(), lines, { [KEY]: { at: NOW - 60_000, v } }, NOW);
  const [entry] = list.readLocalEntries();
  assert.ok(entry.addedAt >= before);
  assert.equal(entry.syncedAt, NOW - 60_000);
});

test("put on by hand in the other browser: the time of that, and a later add beats a removal", () => {
  const b = browser();
  merge(b, lines, { [KEY]: { at: NOW - 60_000, v: null } }, NOW);
  list.addToWatchlist({ id: "tt1", type: "movie", name: "One" });
  const { addedAt } = list.readLocalEntries()[0];
  look(b, lines, addedAt + 30_000);
  assert.deepEqual(b.items[KEY], { at: addedAt, v });
  assert.deepEqual(here(), ["tt1"]);
});

test("back in the list with an older time than a removal known here: it still comes back", () => {
  const b = browser();
  merge(b, lines, { [KEY]: { at: NOW - 5000, v: null } }, NOW);
  list.placeSyncedWatchlist({ id: "tt1", type: "movie", name: "One" }, true, NOW - 60_000);
  look(b, lines, NOW);
  assert.equal(b.items[KEY].at, NOW);
  assert.deepEqual(here(), ["tt1"]);
});
