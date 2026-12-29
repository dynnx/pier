import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// Two browsers on one Pier Server have one storage and each its own memory. What the other one
// does shows here only as a change of the storage and a "storage" event.
const listeners: Array<(event: { key: string | null }) => void> = [];
(globalThis as any).addEventListener = (name: string, fn: never) => {
  if (name === "storage") listeners.push(fn);
};

const cw = await import("../src/lib/local-cw");
const { noteTakenOff, takenOffIn } = await import("../src/lib/taken-off");
const { look, merge, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");

const ME = "p1";
const NOW = Date.now();
const store = `harbor.localcw.v1.${ME}`;
const lines = syncLines({
  watching: () => cw.listLocalCw(undefined, ME),
  saveWatching: (entry: never) => cw.saveLocalCw(entry, ME),
  clearWatching: (id: string, at?: number) => cw.clearLocalCw(id, ME, { at }),
  takenOff: takenOffHere(() => ME),
  playing: () => null,
} as never).filter(({ key }) => key === "watch|");
const film = (id: string, t: number) => ({
  id,
  type: "movie" as const,
  name: id,
  positionMs: 600_000,
  durationMs: 6_000_000,
  t,
});
const play = (id: string, t: number) => cw.saveLocalCw(film(id, t), ME);
const here = () =>
  cw
    .listLocalCw(undefined, ME)
    .map(({ id }) => id)
    .sort();
const saved = (): Record<string, { t: number }> => JSON.parse(localStorage.getItem(store) ?? "{}");
/** The other browser writes the places, and this one hears of it. */
function other(change: (all: Record<string, unknown>) => void) {
  const all = saved();
  change(all);
  localStorage.setItem(store, JSON.stringify(all));
  for (const fn of listeners) fn({ key: store });
}
const item = (book: ReturnType<typeof readBook>, id: string) => book.items[`watch|${id}|${id}`];

test.beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ME, profiles: [{ id: ME, isPrimary: true }] }),
  );
  cw.forgetLocalCw();
});

test("a place taken off in another browser isn't written back by this one", () => {
  play("tt1", NOW - 5000);
  play("tt2", NOW - 4000);
  const book = readBook(null, NOW);
  look(book, lines, NOW - 3000);
  noteTakenOff(store, ["tt1"], NOW - 2000);
  other((all) => delete all.tt1);
  look(book, lines, NOW - 1000);
  assert.equal(item(book, "tt1").v, null);
  play("tt3", NOW);
  assert.deepEqual(Object.keys(saved()).sort(), ["tt2", "tt3"]);
  assert.ok("tt1" in takenOffIn(store));
});

test("a place added in another browser isn't lost when this one saves", () => {
  play("tt1", NOW - 5000);
  other((all) => (all.tt2 = film("tt2", NOW - 1000)));
  play("tt3", NOW);
  assert.deepEqual(here(), ["tt1", "tt2", "tt3"]);
  assert.deepEqual(Object.keys(saved()).sort(), ["tt1", "tt2", "tt3"]);
});

test("an older copy that was written back stays taken off, and a later play brings it back", () => {
  play("tt1", NOW - 9000);
  const book = readBook(null, NOW);
  look(book, lines, NOW - 8000);
  cw.clearLocalCw("tt1", ME);
  look(book, lines, NOW - 7000);
  const at = item(book, "tt1").at;
  other((all) => (all.tt1 = film("tt1", NOW - 9000)));
  cw.forgetLocalCw();
  look(book, lines, NOW - 100);
  assert.deepEqual(here(), []);
  assert.deepEqual([item(book, "tt1").at, item(book, "tt1").v], [at, null]);
  play("tt1", NOW + 1000);
  look(book, lines, NOW + 1000);
  assert.deepEqual(here(), ["tt1"]);
  assert.ok(item(book, "tt1").v !== null && item(book, "tt1").at > at);
});

test("a place from another device keeps the time it was watched", () => {
  const book = readBook(null, NOW);
  look(book, lines, NOW - 9000);
  const v = { type: "movie", name: "tt1", poster: "", position: 600, duration: 6000 };
  merge(book, lines, { "watch|tt1|tt1": { at: NOW - 5000, v } }, NOW);
  assert.equal(saved().tt1.t, NOW - 5000);
  // Another browser, whose sync hasn't heard of it, finds it in the storage.
  const theirs = readBook(null, NOW);
  theirs.lines.push("watch|");
  look(theirs, lines, NOW);
  assert.equal(item(theirs, "tt1").at, NOW - 5000);
});

test("taken off in a browser that closed before its own next sync: this one doesn't take it in", () => {
  const book = readBook(null, NOW);
  look(book, lines, NOW - 9000);
  // Played, told to the others and taken off over there. Only the note says so here.
  noteTakenOff(store, ["tt1"], NOW - 2000);
  const v = { type: "movie", name: "tt1", poster: "", position: 600, duration: 6000 };
  const came = (at: number) => merge(book, lines, { "watch|tt1|tt1": { at, v } }, NOW);
  came(NOW - 5000);
  assert.deepEqual(here(), []);
  assert.ok("tt1" in takenOffIn(store));
  look(book, lines, NOW - 1000);
  assert.deepEqual([item(book, "tt1").v, item(book, "tt1").at], [null, NOW - 2000]);
  // Played somewhere after that.
  came(NOW - 500);
  assert.deepEqual(here(), ["tt1"]);
  assert.equal(saved().tt1.t, NOW - 500);
  look(book, lines, NOW);
  assert.ok(item(book, "tt1").v !== null);
  assert.ok(!("tt1" in takenOffIn(store)));
});

const episode = (number: number, t: number) => ({
  ...film("tt9", t),
  type: "series" as const,
  season: 1,
  episode: number,
});
const row = (number: number) => `watch|tt9|tt9:1:${number}`;
const there = () => cw.listLocalCw(undefined, ME).map((entry) => entry.episode);

test("one episode for another: the one that goes isn't newer than the one that is there", () => {
  const book = readBook(null, NOW);
  cw.saveLocalCw(episode(2, NOW - 9000), ME);
  look(book, lines, NOW - 8000);
  other((all) => (all.tt9 = episode(1, NOW - 5000)));
  look(book, lines, NOW - 1000);
  assert.deepEqual(there(), [1]);
  assert.equal(book.items[row(2)].v, null);
  assert.ok(book.items[row(1)].v !== null);
  // Or a device that takes off all that is older would lose the show.
  assert.ok(book.items[row(1)].at >= book.items[row(2)].at);
});

test("the same with a clock that is behind: one episode is left, never none", () => {
  const book = readBook(null, NOW);
  cw.saveLocalCw(episode(2, NOW - 9000), ME);
  look(book, lines, NOW - 8000);
  other((all) => (all.tt9 = episode(1, NOW - 60_000)));
  look(book, lines, NOW - 1000);
  const left = [1, 2].filter((number) => (book.items[row(number)]?.v ?? null) !== null);
  assert.equal(there().length, 1);
  assert.ok(left.includes(there()[0]!));
  for (const number of [1, 2])
    if (!left.includes(number) && book.items[row(number)])
      assert.ok(book.items[row(there()[0]!)].at >= book.items[row(number)].at);
});
