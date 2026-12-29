import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { clearLocalCw, forgetLocalCw, listLocalCw, saveLocalCw } from "../src/lib/local-cw";
import * as places from "../src/lib/local-cw";
import { emptyBook, look, merge, readBook } from "../src/lib/tv-link/sync";
import { syncLines, type SyncStores } from "../src/lib/tv-link/sync-lines";
import { takenOffHere } from "../src/lib/tv-link/taken-off-here";
import { setCurrentWatchedThresholds } from "../src/lib/watched-threshold";

const NOW = Date.now();
const KEY = "watch|tt1|tt1";
// The limit isn't synced, so each device has its own.
const synced = places.saveSyncedCw ?? ((entry: Parameters<typeof saveLocalCw>[0]) => saveLocalCw(entry));

const film = (percent: number, t: number) => ({
  id: "tt1",
  type: "movie" as const,
  name: "A film",
  positionMs: percent * 60_000,
  durationMs: 100 * 60_000,
  t,
});

/** Two devices with one sync between them, each with its own storage and limit. */
function devices(t: TestContext) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    setCurrentWatchedThresholds({ animeWatchedThreshold: null, nonAnimeWatchedThreshold: null });
    forgetLocalCw();
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const make = (limit: number | null) => {
    const kept = new Map<string, string>();
    const book = emptyBook();
    const stores = {
      watching: () => listLocalCw(),
      saveWatching: (entry) => synced(entry),
      clearWatching: (id, at) => clearLocalCw(id, undefined, { at }),
      playing: () => null,
      takenOff: takenOffHere(() => ""),
    } as Partial<SyncStores> as SyncStores;
    const lines = syncLines(stores).filter((line) => line.key === "watch|");
    const on = <T>(work: () => T): T => {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: {
          getItem: (key: string) => kept.get(key) ?? null,
          setItem: (key: string, value: string) => void kept.set(key, String(value)),
          removeItem: (key: string) => void kept.delete(key),
          key: (index: number) => [...kept.keys()][index] ?? null,
          get length() {
            return kept.size;
          },
        },
      });
      forgetLocalCw();
      setCurrentWatchedThresholds({ animeWatchedThreshold: null, nonAnimeWatchedThreshold: limit });
      return work();
    };
    return {
      book,
      watch: (percent: number, at: number) => on(() => saveLocalCw(film(percent, at))),
      look: (at: number) => on(() => void look(book, lines, at)),
      take: (from: { book: typeof book }, at: number) =>
        on(() => void merge(book, lines, structuredClone(from.book.items), at)),
      /** The same, closed once the place is written and before the sync's own book is. */
      takeAndClose: (from: { book: typeof book }, at: number) =>
        on(() => {
          let saved = "";
          const items = structuredClone(from.book.items);
          merge(book, lines, items, at, (now) => void (saved = JSON.stringify(now)));
          for (const key of Object.keys(book)) delete (book as Record<string, unknown>)[key];
          Object.assign(book, readBook(saved));
        }),
      takenOffAt: () => on(() => takenOffHere(() => "").at("watch|", "tt1")),
      percent: () => on(() => (listLocalCw()[0]?.positionMs ?? 0) / 60_000),
    };
  };
  return make;
}

/** Watched to 80 %, synced, on to 93 %, synced both ways. */
function goOn(t: TestContext, mine: number, theirs: number | null) {
  const make = devices(t);
  const [a, b] = [make(mine), make(theirs)];
  a.watch(80, NOW - 60_000);
  a.look(NOW - 59_000);
  b.take(a, NOW - 58_000);
  b.look(NOW - 57_000);
  assert.equal(b.percent(), 80);
  a.watch(93, NOW - 50_000);
  a.look(NOW - 49_000);
  b.take(a, NOW - 48_000);
  b.look(NOW - 47_000);
  a.take(b, NOW - 46_000);
  a.look(NOW - 45_000);
  assert.ok(a.book.items[KEY].v, "not taken off");
  assert.equal(a.percent(), 93, "still here at its place");
  return { a, b };
}

for (const limit of [95, 100])
  test(`with the limit on ${limit} a film stopped at 93 % keeps its place on both devices`, (t) => {
    const { b } = goOn(t, limit, limit);
    assert.equal(b.percent(), 93);
  });

for (const limit of [95, 100])
  test(`a second device without a limit doesn't take it off the one with ${limit}`, (t) => {
    const { b } = goOn(t, limit, null);
    assert.equal(b.percent(), 0, "counts as watched there");
    assert.equal(b.takenOffAt(), undefined, "nobody took it off there");
  });

test("closed right after it took the place, a device without a limit tells no one it was taken off", (t) => {
  const make = devices(t);
  const [a, b, c] = [make(95), make(null), make(95)];
  a.watch(80, NOW - 60_000);
  a.look(NOW - 59_000);
  for (const other of [b, c]) {
    other.take(a, NOW - 58_000);
    other.look(NOW - 57_000);
  }
  a.watch(93, NOW - 50_000);
  a.look(NOW - 49_000);
  b.takeAndClose(a, NOW - 48_000);
  b.look(NOW - 47_000);
  assert.ok(b.book.items[KEY].v, "not taken off");
  c.take(b, NOW - 46_000);
  c.look(NOW - 45_000);
  assert.equal(c.percent(), 80, "the third device keeps it");
  c.take(a, NOW - 44_000);
  assert.equal(c.percent(), 93, "and gets the newer place");
  b.take(a, NOW - 43_000);
  b.look(NOW - 42_000);
  assert.ok(b.book.items[KEY].v, "still not");
});

test("a film played to its end goes from both", (t) => {
  const { a, b } = goOn(t, 95, 95);
  a.watch(97, NOW - 40_000);
  a.look(NOW - 39_000);
  b.take(a, NOW - 38_000);
  b.look(NOW - 37_000);
  assert.equal(a.percent(), 0);
  assert.equal(b.percent(), 0);
});
