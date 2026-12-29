import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test, { mock } from "node:test";
import "./_localstorage-stub.ts";

const ME = "p1";
const WATCHLIST = `harbor.watchlist.v1.${ME}`;
const WATCHING = `harbor.localcw.v1.${ME}`;
const BOOK = `harbor.tvlink.sync.v1.${ME}`;

// A second process of this file is the app starting again with the storage it was left with.
const given = process.env.LOST_LISTS_STORAGE;
if (given)
  for (const [key, value] of Object.entries(JSON.parse(given)))
    localStorage.setItem(key, `${value}`);
Object.assign(window, { location: { hostname: "localhost", protocol: "http:" } });

// The stub's events go nowhere; what the stores keep in memory only goes when they hear one.
const events = new EventTarget();
for (const name of ["addEventListener", "removeEventListener", "dispatchEvent"] as const)
  (globalThis as Record<string, unknown>)[name] = events[name].bind(events);

const { purgeStremioAccountData } = await import("../src/lib/auth");
const cw = await import("../src/lib/local-cw");
const watchlist = await import("../src/lib/watchlist");
const { stremioRemovals } = await import("../src/lib/stremio-listed");
const { findLost } = await import("../src/lib/tv-link/lost");
const { look, merge, readBook, emptyBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");
type SyncBook = import("../src/lib/tv-link/sync").SyncBook;
type SyncStores = Parameters<typeof syncLines>[0];

const film = (n: number) => ({ id: `tt000000${n}`, type: "movie" as const, name: `Film ${n}` });
/** The real readers and writers of both lists, as use-link-sync.ts connects them. */
const lines = () =>
  syncLines({
    watchlist: watchlist.readLocalEntries,
    setWatchlist: watchlist.placeSyncedWatchlist,
    watching: () => cw.listLocalCw(undefined, ME),
    saveWatching: (entry) => cw.saveLocalCw(entry, ME),
    clearWatching: (id) => cw.clearLocalCw(id, ME),
    playing: () => null,
    takenOff: takenOffHere(() => ME),
  } as Partial<SyncStores> as SyncStores).filter(({ key }) =>
    ["watch|", "watchlist|"].includes(key),
  );
const watch = (n: number, seconds: number, t: number) =>
  cw.saveLocalCw({ ...film(n), positionMs: seconds * 1000, durationMs: 6_000_000, t }, ME);
const profile = (id: string) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: id, profiles: [{ id, name: "Me", isPrimary: true }] }),
  );
/** What the stores keep in memory goes, as when the app starts again. */
function reopen() {
  for (const id of ["other", ME]) {
    profile(id);
    window.dispatchEvent(new Event("harbor:active-profile-changed"));
  }
  findLost();
}
const round = (now = Date.now()): SyncBook => {
  const book = readBook(localStorage.getItem(BOOK), now);
  look(book, lines(), now);
  localStorage.setItem(BOOK, JSON.stringify(book));
  return structuredClone(book);
};
const gone = (book: SyncBook) =>
  Object.keys(book.items)
    .filter((key) => book.items[key].v === null)
    .sort();
const saved = () =>
  watchlist
    .readLocalEntries()
    .map(({ id }) => id)
    .sort();
const watching = () =>
  Object.fromEntries(cw.listLocalCw(undefined, ME).map((e) => [e.id, e.positionMs / 1000]));

const ALL = [1, 2, 3, 4].map((n) => film(n).id);
const PLACES = Object.fromEntries(ALL.map((id, i) => [id, (i + 1) * 100]));
const START = Date.now() - 60_000;

function start(): SyncBook {
  localStorage.clear();
  reopen();
  round(START - 1000);
  // Added at the time of that look, not later than it.
  mock.timers.enable({ apis: ["Date"], now: START });
  for (const n of [1, 2, 3, 4]) {
    watchlist.addToWatchlist(film(n));
    watch(n, n * 100, START + n);
  }
  mock.timers.reset();
  return round(START);
}

const DAMAGE: Record<string, (key: string) => void> = {
  missing: (key) => localStorage.removeItem(key),
  "half-written": (key) => localStorage.setItem(key, localStorage.getItem(key)!.slice(0, -20)),
  "without text": (key) => localStorage.setItem(key, ""),
  "null instead of a list": (key) => localStorage.setItem(key, "null"),
  "the wrong kind of value": (key) =>
    localStorage.setItem(key, key === WATCHLIST ? '{"a":1}' : "[1]"),
};
const STORES = { both: [WATCHLIST, WATCHING], watchlist: [WATCHLIST], watching: [WATCHING] };

if (given) {
  // Both writes happen before the sync takes its first look.
  watchlist.addToWatchlist(film(5));
  watch(5, 500, Date.now());
  const book = round();
  console.log(
    `RESULT ${JSON.stringify({ gone: gone(book), saved: saved(), watching: watching() })}`,
  );
  process.exit(0);
}

for (const [how, damage] of Object.entries(DAMAGE))
  for (const [which, keys] of Object.entries(STORES))
    test(`${which} ${how}: nothing is told as taken off, and it comes back`, () => {
      const before = start();
      keys.forEach(damage);
      reopen();
      const book = round();
      assert.deepEqual(gone(book), []);
      assert.deepEqual(book.items, before.items, "nothing gets a new time either");
      assert.deepEqual(saved(), ALL);
      assert.deepEqual(watching(), PLACES);
      // From here on it is an ordinary list again.
      watchlist.removeFromWatchlist(ALL[0]);
      cw.clearLocalCw(ALL[0], ME);
      assert.deepEqual(gone(round()), [`watchlist|${ALL[0]}`, `watch|${ALL[0]}|${ALL[0]}`].sort());
    });

test("Continue Watching comes back in the order it was watched", () => {
  start();
  for (const n of [3, 1]) {
    watch(n, n * 100 + 50, START + (n === 3 ? 5000 : 5500));
    round(START + (n === 3 ? 6000 : 7000));
  }
  localStorage.removeItem(WATCHING);
  reopen();
  round();
  assert.deepEqual(
    cw
      .listLocalCw(undefined, ME)
      .slice(0, 2)
      .map(({ id }) => id),
    [ALL[0], ALL[2]],
  );
});

test("a list emptied by hand is told as empty, also after a restart", () => {
  for (const restart of [false, true]) {
    start();
    for (const id of ALL) {
      watchlist.removeFromWatchlist(id);
      cw.clearLocalCw(id, ME);
    }
    if (restart) reopen();
    assert.equal(gone(round()).length, 8);
    reopen();
    assert.equal(gone(round()).length, 8);
    assert.deepEqual([saved(), watching()], [[], {}]);
  }
});

test("one list damaged, the other emptied by hand", () => {
  start();
  localStorage.removeItem(WATCHLIST);
  ALL.forEach((id) => cw.clearLocalCw(id, ME));
  reopen();
  assert.deepEqual(
    gone(round()),
    ALL.map((id) => `watch|${id}|${id}`),
  );
  assert.deepEqual([saved(), watching()], [ALL, {}]);
});

test("a second damage counts again, the same one only once", () => {
  start();
  for (const text of ["[{", "[{", "[{{"]) {
    localStorage.setItem(WATCHLIST, text);
    reopen();
    assert.deepEqual(gone(round()), []);
    assert.deepEqual(saved(), ALL, text);
  }
  localStorage.removeItem(WATCHLIST);
  reopen();
  round();
  localStorage.removeItem(WATCHLIST);
  reopen();
  assert.deepEqual(gone(round()), []);
  assert.deepEqual(saved(), ALL);
});

test("a list missing since before this version kept notes is not taken for empty", () => {
  start();
  localStorage.removeItem(WATCHLIST);
  localStorage.removeItem("harbor.tvlink.lost.v1");
  assert.deepEqual(gone(round()), []);
  assert.deepEqual(saved(), ALL);
});

test("the very first start of a new device takes the lists in and tells nothing", () => {
  const other = start();
  localStorage.clear();
  reopen();
  const first = round();
  assert.deepEqual(first.items, {});
  const book = emptyBook();
  look(book, lines(), Date.now());
  merge(book, lines(), other.items, Date.now());
  assert.deepEqual([saved(), watching()], [ALL, PLACES]);
  look(book, lines(), Date.now() + 1);
  assert.deepEqual(book.items, other.items);
  watchlist.removeFromWatchlist(ALL[1]);
  look(book, lines(), Date.now() + 2);
  assert.deepEqual(gone(book), [`watchlist|${ALL[1]}`]);
});

test("a sign-out takes the lists off this device, and they do not come back as lost", () => {
  start();
  // Stremio had all four on its list. What it never had would stay (BUG 597).
  localStorage.setItem(
    `harbor.auth.${ME}`,
    JSON.stringify({ authKey: "made-up-A", user: { _id: "A", email: "" } }),
  );
  const listed = ALL.map((_id) => ({ _id, removed: false, temp: false, _mtime: START }));
  stremioRemovals(WATCHLIST, "made-up-A", listed, Date.now());
  purgeStremioAccountData(ME, "made-up-A");
  assert.equal(localStorage.getItem(WATCHLIST), null);
  for (let i = 0; i < 2; i++) {
    reopen();
    assert.deepEqual(gone(round()), []);
    assert.deepEqual([saved(), watching()], [[], {}]);
  }
});

for (const how of ["missing", "half-written"])
  test(`${how} when the app starts, and written over before the first look`, () => {
    start();
    [WATCHLIST, WATCHING].forEach(DAMAGE[how]);
    const storage = Object.fromEntries(
      Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((key) => [
        key,
        localStorage.getItem(key),
      ]),
    );
    const run = spawnSync(process.execPath, [...process.execArgv, import.meta.filename], {
      env: { ...process.env, NODE_TEST_CONTEXT: "", LOST_LISTS_STORAGE: JSON.stringify(storage) },
      encoding: "utf8",
    });
    const line = /RESULT (.*)/.exec(run.stdout)?.[1];
    assert.ok(line, run.stderr);
    assert.deepEqual(JSON.parse(line), {
      gone: [],
      saved: [...ALL, film(5).id],
      watching: { ...PLACES, [film(5).id]: 500 },
    });
  });

for (const [how, damage] of Object.entries(DAMAGE))
  test(`taken off by hand just before the store was ${how}: that one stays off`, () => {
    start();
    watchlist.removeFromWatchlist(ALL[0]);
    cw.clearLocalCw(ALL[1], ME);
    [WATCHLIST, WATCHING].forEach(damage);
    reopen();
    assert.deepEqual(gone(round()), [`watchlist|${ALL[0]}`, `watch|${ALL[1]}|${ALL[1]}`]);
    const { [ALL[1]]: _, ...places } = PLACES;
    assert.deepEqual([saved(), watching()], [ALL.slice(1), places]);
  });

test("a place that made room for newer ones doesn't come back with a lost list", () => {
  start();
  for (let n = 100; n < 160; n++) {
    const id = `tt0000${n}`;
    cw.saveLocalCw(
      { id, type: "movie", name: id, positionMs: 60_000, durationMs: 6_000_000, t: START + n },
      ME,
    );
  }
  round(START + 1000);
  const before = watching();
  assert.equal(Object.keys(before).length, 60);
  localStorage.removeItem(WATCHING);
  reopen();
  assert.deepEqual(gone(round()), []);
  assert.deepEqual(watching(), before);
});

test("what came with the very last sync comes back when its list is gone at the next start", () => {
  localStorage.clear();
  reopen();
  const at = START;
  const book = round(at - 1000);
  const title = { type: "movie", name: "Film 1", poster: "" };
  merge(
    book,
    lines(),
    {
      [`watchlist|${ALL[0]}`]: { at, v: title },
      [`watch|${ALL[0]}|${ALL[0]}`]: { at, v: { ...title, position: 100, duration: 6000 } },
    },
    at,
  );
  localStorage.setItem(BOOK, JSON.stringify(book));
  assert.deepEqual([saved(), watching()], [[ALL[0]], { [ALL[0]]: 100 }]);
  STORES.both.forEach((key) => localStorage.removeItem(key));
  reopen();
  assert.deepEqual(gone(round()), []);
  assert.deepEqual([saved(), watching()], [[ALL[0]], { [ALL[0]]: 100 }]);
});
