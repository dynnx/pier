import assert from "node:assert/strict";
import test, { mock } from "node:test";
import "./_localstorage-stub.ts";

// A film added while it was still on the watchlist here, but already taken off elsewhere: the add
// came last, so the film stays (BUG 317).
const list = await import("../src/lib/watchlist");
const { look, merge, pick, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");

const ME = "p1";
const START = 1_790_000_000_000;
const FILM = { id: "tt1", type: "movie", name: "One" };
const KEY = "watchlist|tt1";
const lines = syncLines({
  watchlist: list.readLocalEntries,
  setWatchlist: list.placeSyncedWatchlist,
  takenOff: takenOffHere(() => ME),
} as never).filter(({ key }) => key === "watchlist|");

type Disk = { rows: [string, string][] };
type Device = { disk: Disk; book: ReturnType<typeof readBook> };
const disk = (): Disk => ({
  rows: [
    [
      "harbor.profiles.v1",
      JSON.stringify({ activeId: ME, profiles: [{ id: ME, isPrimary: true }] }),
    ],
  ],
});
const device = (on = disk()): Device => ({ disk: on, book: readBook(null, Date.now()) });
/** Runs something in the app of this device, which looks at once at what changed. */
function on<T>(one: Device, run: () => T): T {
  localStorage.clear();
  for (const [key, value] of one.disk.rows) localStorage.setItem(key, value);
  const got = run();
  look(one.book, lines, Date.now());
  one.disk.rows = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map(
    (key) => [key, localStorage.getItem(key)!],
  );
  return got;
}
const wait = (seconds: number) => mock.timers.setTime(Date.now() + seconds * 1000);
const times = (book: Device["book"]) =>
  Object.fromEntries(Object.entries(book.items).map(([key, { at }]) => [key, at]));
const file = { book: readBook(null, START) };
const sync = (one: Device) =>
  on(one, () => {
    look(one.book, lines, Date.now());
    const theirs = pick(file.book, lines, times(one.book), () => true).items;
    merge(one.book, lines, theirs, Date.now());
    Object.assign(file.book.items, pick(one.book, lines, times(file.book), () => true).items);
  });
const everyone = (...all: Device[]) => {
  for (let round = 0; round < 3; round += 1)
    for (const one of all) {
      wait(60);
      sync(one);
    }
};
const has = (one: Device) => on(one, () => list.readLocalEntries().some(({ id }) => id === "tt1"));

const ADDS: [string, () => void][] = [
  ["from the assistant", () => list.addToWatchlist(FILM)],
  ["from the menu or the library", () => list.setLocalWatchlistAcknowledged(FILM, true)],
];

test.beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: START });
  file.book = readBook(null, START);
});
test.afterEach(() => mock.timers.reset());

for (const [from, add] of ADDS)
  for (const way of ["apps", "server"] as const)
    for (const first of ["the one that took it off", "the one that added it"]) {
      test(`added again ${from}, ${way}, ${first} syncs first: it stays everywhere`, () => {
        const server = disk();
        const a = device(way === "server" ? server : disk());
        const b = device(way === "server" ? server : disk());
        const d = device();
        on(a, () => list.addToWatchlist(FILM));
        everyone(a, b, d);
        assert.deepEqual([a, b, d].map(has), [true, true, true]);
        wait(600);
        on(d, () => list.removeFromWatchlist("tt1"));
        wait(10);
        on(b, add);
        wait(10);
        for (const one of first === "the one that added it" ? [b, d] : [d, b]) sync(one);
        everyone(a, b, d);
        assert.deepEqual([a, b, d].map(has), [true, true, true]);
      });
    }

test("another browser took it off the shared list, this one didn't look and it is added here", () => {
  const server = disk();
  const [a, b, d] = [device(server), device(server), device()];
  on(a, () => list.addToWatchlist(FILM));
  everyone(a, b, d);
  wait(600);
  on(d, () => list.removeFromWatchlist("tt1"));
  wait(10);
  sync(d);
  wait(10);
  sync(a);
  wait(3);
  on(b, () => list.addToWatchlist(FILM));
  wait(20);
  everyone(b, a, d);
  assert.deepEqual([a, b, d].map(has), [true, true, true]);
});

test("taken off after it was added again: it goes everywhere", () => {
  const [a, d] = [device(), device()];
  on(a, () => list.addToWatchlist(FILM));
  everyone(a, d);
  on(a, () => list.setLocalWatchlistAcknowledged(FILM, true));
  wait(10);
  on(d, () => list.removeFromWatchlist("tt1"));
  everyone(a, d);
  assert.deepEqual([a, d].map(has), [false, false]);
});

test("a film that nobody added again keeps its time, and a removal still counts", () => {
  const [a, d] = [device(), device()];
  on(a, () => list.addToWatchlist(FILM));
  wait(10);
  sync(a);
  const { at } = a.book.items[KEY];
  wait(600);
  on(d, () => look(d.book, lines, Date.now()));
  sync(d);
  everyone(a, d);
  assert.deepEqual([a.book.items[KEY].at, d.book.items[KEY].at], [at, at]);
  on(d, () => list.removeFromWatchlist("tt1"));
  everyone(d, a);
  assert.deepEqual([a, d].map(has), [false, false]);
});

test("added again: the place in the list on screen doesn't change from the menu", () => {
  const a = device();
  on(a, () => list.addToWatchlist(FILM));
  wait(60);
  on(a, () => list.setLocalWatchlistAcknowledged(FILM, true));
  const [entry] = on(a, () => list.readLocalEntries());
  assert.deepEqual([entry.addedAt, entry.syncedAt], [START, START + 60_000]);
});

test("a time ahead of this clock is not taken over", () => {
  const a = device();
  on(a, () => list.addToWatchlist(FILM));
  const { at } = a.book.items[KEY];
  wait(3600);
  on(a, () => list.setLocalWatchlistAcknowledged(FILM, true));
  a.book.items[KEY].at = at;
  const seen = (now: number) =>
    on(a, () => {
      look(a.book, lines, now);
      return a.book.items[KEY].at;
    });
  assert.equal(seen(Date.now() - 1000), at);
  assert.equal(seen(Date.now()), START + 3_600_000);
});
