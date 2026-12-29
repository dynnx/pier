import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { localToLibraryItem } from "../src/lib/continue-watching";
import { clearLocalCw, listLocalCw, localCwStore, saveLocalCw } from "../src/lib/local-cw";
import { takenOffIn } from "../src/lib/taken-off";
import { emptyBook, look } from "../src/lib/tv-link/sync";
import { syncLines, type SyncStores } from "../src/lib/tv-link/sync-lines";
import { takenOffHere } from "../src/lib/tv-link/taken-off-here";
import { setCurrentWatchedThresholds } from "../src/lib/watched-threshold";

const NOW = Date.now();
const KEY = "watch|tt1|tt1";

const limit = (percent: number | null) =>
  setCurrentWatchedThresholds({ animeWatchedThreshold: null, nonAnimeWatchedThreshold: percent });

const film = (percent: number, t = NOW - 1000, id = "tt1") => ({
  id,
  type: "movie" as const,
  name: "A film",
  positionMs: percent * 60_000,
  durationMs: 100 * 60_000,
  t,
});

// The row leaves out what counts as watched.
const shown = () =>
  listLocalCw().filter((entry) => !localToLibraryItem(entry).state.flaggedWatched);

/** The Continue Watching line of the sync, with the real store behind it. */
function setUp(t: TestContext) {
  const kept = new Map<string, string>();
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, String(value)),
      removeItem: (key: string) => void kept.delete(key),
      clear: () => kept.clear(),
      key: (index: number) => [...kept.keys()][index] ?? null,
      get length() {
        return kept.size;
      },
    },
  });
  t.after(() => {
    for (const { id } of listLocalCw()) clearLocalCw(id);
    limit(null);
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const stores = {
    watching: () => listLocalCw(),
    saveWatching: (entry) => saveLocalCw(entry),
    clearWatching: (id, at) => clearLocalCw(id, undefined, { at }),
    playing: () => null,
    takenOff: takenOffHere(() => ""),
  } as Partial<SyncStores> as SyncStores;
  const lines = syncLines(stores).filter((line) => line.key === "watch|");
  assert.equal(lines.length, 1);
  return { lines, book: emptyBook() };
}

test("a lower limit hides a film, and tells nobody it was taken off", (t) => {
  const { lines, book } = setUp(t);
  limit(90);
  saveLocalCw(film(80));
  look(book, lines, NOW);
  assert.equal(shown().length, 1);

  limit(70);
  assert.equal(shown().length, 0, "hidden by the new limit");
  look(book, lines, NOW + 1000);
  assert.ok(book.items[KEY].v, "still a place for the other devices");
  assert.deepEqual(takenOffIn(localCwStore()), {});

  limit(90);
  assert.equal(shown().length, 1, "and there again with the old limit");
});

test("a film below a chosen limit above 92 % keeps its place", (t) => {
  const { lines, book } = setUp(t);
  limit(95);
  saveLocalCw(film(80));
  look(book, lines, NOW);
  saveLocalCw(film(93, NOW));
  look(book, lines, NOW + 1000);
  assert.ok(book.items[KEY].v, "not told as taken off");
  assert.deepEqual(takenOffIn(localCwStore()), {});
  assert.equal(shown().length, 1);

  saveLocalCw(film(96, NOW + 2000));
  assert.equal(listLocalCw().length, 0, "finished at the chosen limit");
});

test("a lower limit does not throw away the place that comes from another device", (t) => {
  const { lines } = setUp(t);
  limit(70);
  saveLocalCw(film(60));
  lines[0].write(
    { [KEY]: { type: "movie", name: "A film", position: 4800, duration: 6000 } },
    { [KEY]: NOW },
  );
  assert.equal(listLocalCw()[0]?.positionMs, 4_800_000);
  assert.deepEqual(takenOffIn(localCwStore()), {});
});

test("without a chosen limit a film is still finished at 92 %", (t) => {
  setUp(t);
  limit(null);
  saveLocalCw(film(91));
  assert.equal(listLocalCw().length, 1);
  saveLocalCw(film(92, NOW));
  assert.equal(listLocalCw().length, 0);
});
