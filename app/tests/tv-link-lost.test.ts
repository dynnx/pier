import assert from "node:assert/strict";
import test from "node:test";
import type { LocalCwEntry } from "../src/lib/local-cw";
import { DEFAULT, NEW_INSTALL } from "../src/lib/settings/defaults";
import { loadStoredSettings } from "../src/lib/settings/load";
import type { Settings } from "../src/lib/settings/types";
import { readLiveAlerts, toggleLiveAlert } from "../src/lib/sports/live-alerts";
import {
  emptyBook,
  look,
  merge,
  readBook,
  type Json,
  type SyncBook,
  type SyncItems,
  type SyncLine,
} from "../src/lib/tv-link/sync";
import { findLost, forgetStore, lostAt } from "../src/lib/tv-link/lost";
import { syncLines, type SyncStores } from "../src/lib/tv-link/sync-lines";
import { vaultLines, type VaultStores } from "../src/lib/tv-link/vault-lines";

// In the past, since the stores never take a time ahead of the clock.
const NOW = 1_790_000_000_000;
const HOUR = 3_600_000;

const held = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    get length() {
      return held.size;
    },
    key: (i: number) => [...held.keys()][i] ?? null,
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  },
});

const parsed = <T>(key: string, start: T): T => {
  try {
    return JSON.parse(held.get(key) ?? "") as T;
  } catch {
    return start;
  }
};
const store = (key: string, value: unknown) => held.set(key, JSON.stringify(value));

/** The app's lines over stores that keep themselves in localStorage, as the real ones do. */
function app() {
  held.clear();
  const nothing = () => {};
  const self = {
    settings: () => loadStoredSettings("harbor.settings.shared"),
    update: (patch: Partial<Settings>) =>
      store("harbor.settings.shared", { ...self.settings(), ...patch }),
    sports: () => ({ leagues: [], teams: [], home: {} }),
    saveSports: nothing,
    league: () => undefined,
    esports: () => [],
    toggleEsports: nothing,
    twitch: () => readLiveAlerts().followed,
    toggleTwitch: (channel) => toggleLiveAlert(channel),
    manga: () => ({ language: "", autoNext: true, modes: {}, directions: {} }),
    saveManga: nothing,
    playlists: () => new Map(),
    channels: () => [],
    favorites: () => [],
    toggleFavorite: nothing,
    groups: () => ({}),
    saveGroups: nothing,
    lists: () => parsed("harbor.customlists.v1", []),
    putList: (id, next) => {
      const rest = self.lists().filter((list) => list.id !== id);
      store(
        "harbor.customlists.v1",
        next ? [...rest, { id, createdAt: 0, updatedAt: 0, ...next }] : rest,
      );
    },
    watchlist: () => parsed("harbor.watchlist.v1.main", []),
    setWatchlist: (entry, on) => {
      const rest = self.watchlist().filter((row) => row.id !== entry.id);
      store("harbor.watchlist.v1.main", on ? [...rest, { ...entry, addedAt: 7 }] : rest);
    },
    watching: () => Object.values(parsed<Record<string, LocalCwEntry>>(CW, {})),
    saveWatching: (entry) =>
      store(CW, { ...parsed<Record<string, LocalCwEntry>>(CW, {}), [entry.id]: entry }),
    clearWatching: (id) => {
      const all = parsed<Record<string, LocalCwEntry>>(CW, {});
      delete all[id];
      store(CW, all);
    },
    playing: () => null,
  } as SyncStores;
  store("harbor.settings.shared", { ...DEFAULT, ...NEW_INSTALL });
  return { self, lines: syncLines(self) };
}
const CW = "harbor.localcw.v1.main";

const place = (id: string, episode: number, t: number, seconds = 60): LocalCwEntry => ({
  id,
  type: "series",
  name: id,
  season: 1,
  episode,
  positionMs: seconds * 1000,
  durationMs: 600_000,
  t,
});
const row = (name: string, position: number) => ({
  type: "series",
  name,
  poster: "",
  position,
  duration: 600,
});
const removed = (book: SyncBook): string[] =>
  Object.keys(book.items).filter((key) => book.items[key].v === null);
const settled = (book: SyncBook, lines: SyncLine[], at: number) => {
  look(book, lines, at);
  assert.equal(look(book, lines, at + 1), false, "nothing more to tell");
};

test("damaged lists are not told as taken off, and come back from what was synced", () => {
  const { self, lines } = app();
  const book = emptyBook();
  self.putList("ab", {
    name: "Mine",
    items: [{ id: "tt1", type: "movie", name: "A", addedAt: 1 }],
  });
  self.setWatchlist({ id: "tt2", type: "movie", name: "B" }, true);
  self.saveWatching(place("tt3", 2, NOW - HOUR));
  self.toggleTwitch({ login: "someone", name: "Someone" });
  settled(book, lines, NOW);
  const before = structuredClone(book.items);

  held.set("harbor.customlists.v1", '[{"id":"ab","na');
  held.set("harbor.watchlist.v1.main", "");
  held.set(CW, "{{");
  held.set("harbor.sports.live-alerts.v1", "\u0000\u0000");
  look(book, lines, NOW + 1000);
  assert.deepEqual(removed(book), []);
  assert.deepEqual(book.items, before, "nothing is dated anew either");
  assert.equal(self.lists()[0]?.name, "Mine");
  assert.equal(self.watchlist()[0]?.id, "tt2");
  assert.deepEqual(self.watching()[0], { ...place("tt3", 2, NOW - HOUR), videoId: "tt3:1:2" });
  assert.deepEqual(self.twitch(), [{ login: "someone", name: "Someone" }]);
  settled(book, lines, NOW + 2000);

  // From here on a removal is one again.
  self.putList("ab", null);
  look(book, lines, NOW + 3000);
  assert.deepEqual(book.items["list|ab"], { at: NOW + 3000, v: null });
});

test("a store that writes over what it could not read is still not believed", () => {
  const { self, lines } = app();
  const book = emptyBook();
  for (const id of ["tt1", "tt2", "tt3"]) self.setWatchlist({ id, type: "movie", name: id }, true);
  settled(book, lines, NOW);
  held.set("harbor.watchlist.v1.main", "[{");
  // Another line's change makes a look while it is damaged; the book is lost before it is saved.
  look(readBook(JSON.stringify(book)), lines, NOW + 500);
  held.set("harbor.watchlist.v1.main", "[]");
  self.setWatchlist({ id: "tt4", type: "movie", name: "tt4" }, true);
  look(book, lines, NOW + 1000);
  assert.deepEqual(removed(book), []);
  assert.deepEqual(
    self
      .watchlist()
      .map((entry) => entry.id)
      .sort(),
    ["tt1", "tt2", "tt3", "tt4"],
  );
});

test("damaged settings are not told as put back to how they start", () => {
  const { self, lines } = app();
  const book = emptyBook();
  look(book, lines, NOW);
  self.update({ autoSkipIntro: true, hideSpoilers: true, preferredAudioLangs: ["Korean"] });
  settled(book, lines, NOW + 1);
  const before = structuredClone(book.items);
  held.set("harbor.settings.shared", '{"autoSkipIntro":tr');
  look(book, lines, NOW + 1000);
  assert.deepEqual(book.items, before);
  const { autoSkipIntro, hideSpoilers, preferredAudioLangs } = self.settings();
  assert.deepEqual([autoSkipIntro, hideSpoilers, preferredAudioLangs], [true, true, ["Korean"]]);
  self.update({ hideSpoilers: false });
  look(book, lines, NOW + 2000);
  assert.deepEqual(book.items["pref|hideSpoilers"], { at: NOW + 2000, v: false });
});

test("the wrong kind of value counts as damaged, and the same damage only once", () => {
  const { self, lines } = app();
  const book = emptyBook();
  self.setWatchlist({ id: "tt1", type: "movie", name: "A" }, true);
  settled(book, lines, NOW);
  // Nothing can be written here, so the damage stays.
  const stuck = lines.map((line) =>
    line.key === "watchlist|" ? { ...line, write: () => {} } : line,
  );
  held.set("harbor.watchlist.v1.main", "null");
  self.watchlist = () => [];
  look(book, stuck, NOW + 1000);
  assert.notEqual(book.items["watchlist|tt1"].v, null);
  settled(book, stuck, NOW + 2000);
});

test("a book remembers across a restart what it has already dealt with", () => {
  const { self, lines } = app();
  const book = emptyBook();
  self.setWatchlist({ id: "tt1", type: "movie", name: "A" }, true);
  settled(book, lines, NOW);
  held.set("harbor.watchlist.v1.main", "?");
  look(book, lines, NOW + 1000);
  const again = readBook(JSON.stringify(book));
  self.setWatchlist({ id: "tt1", type: "movie", name: "A" }, false);
  look(again, lines, NOW + 2000);
  assert.deepEqual(removed(again), ["watchlist|tt1"]);
});

test("keys in damaged settings are asked for again, not removed everywhere", () => {
  held.clear();
  store("harbor.settings.shared", { tmdbKey: "abcd1234", rdKey: "efgh5678" });
  const settings = () => parsed<Partial<Settings>>("harbor.settings.shared", {});
  const lines = vaultLines({
    ready: () => true,
    settings: () => ({ ...DEFAULT, ...settings() }),
    update: (patch: Partial<Settings>) =>
      store("harbor.settings.shared", { ...settings(), ...patch }),
    playlists: () => [],
    playlistKeys: () => null,
    addons: () => null,
    placeAddons: () => {},
    sessions: Object.fromEntries(
      ["trakt", "simkl", "anilist", "mal", "stremio"].map((name) => [
        name,
        { get: () => null, set: () => {} },
      ]),
    ),
    pin: () => null,
    setPin: () => {},
    servers: () => [],
    serversAway: () => false,
    placeServers: () => {},
  } as unknown as VaultStores);
  const book = emptyBook();
  look(book, lines, NOW);
  assert.ok(book.items["key|tmdb"]);
  held.set("harbor.settings.shared", "{");
  look(book, lines, NOW + 1000);
  assert.deepEqual(removed(book), []);
  const file: SyncItems = { "key|tmdb": { at: 5, v: "abcd1234" as Json } };
  merge(book, lines, file, NOW + 1000);
  assert.equal(settings().tmdbKey, "abcd1234");
});

test("a place kept while nobody looked is as old as it is, and loses to a newer one", () => {
  const { self, lines } = app();
  const book = emptyBook();
  settled(book, lines, NOW);
  // Watched here without a connection, or found later in the library of Stremio.
  self.saveWatching(place("tt1", 2, NOW + HOUR, 100));
  self.saveWatching(place("tt2", 1, NOW + HOUR, 100));
  look(book, lines, NOW + 5 * HOUR);
  assert.equal(book.items["watch|tt1|tt1:1:2"].at, NOW + HOUR);
  merge(
    book,
    lines,
    {
      "watch|tt1|tt1:1:2": { at: NOW + 2 * HOUR, v: null },
      "watch|tt1|tt1:1:4": { at: NOW + 2 * HOUR, v: row("tt1", 300) },
      "watch|tt2|tt2:1:1": { at: NOW + 3 * HOUR, v: row("tt2", 450) },
    },
    NOW + 5 * HOUR,
  );
  const at = (id: string) => self.watching().find((entry) => entry.id === id);
  assert.deepEqual([at("tt1")?.episode, at("tt1")?.positionMs], [4, 300_000]);
  assert.equal(at("tt2")?.positionMs, 450_000);
});

test("an older place that turns up later does not replace the newer one it has", () => {
  const { self, lines } = app();
  const book = emptyBook();
  settled(book, lines, NOW);
  merge(book, lines, { "watch|tt1|tt1:1:4": { at: NOW + HOUR, v: row("tt1", 300) } }, NOW + HOUR);
  self.saveWatching(place("tt1", 2, NOW - HOUR, 500));
  look(book, lines, NOW + 2 * HOUR);
  assert.deepEqual(book.items["watch|tt1|tt1:1:4"], { at: NOW + HOUR, v: row("tt1", 300) });
  assert.equal(self.watching()[0].episode, 4);
  settled(book, lines, NOW + 3 * HOUR);
  // The same episode, further back.
  self.saveWatching(place("tt1", 4, NOW - HOUR, 20));
  look(book, lines, NOW + 4 * HOUR);
  assert.equal(self.watching()[0].positionMs, 300_000);
});

test("going to the next episode clears the one before it at that moment, not later", () => {
  const { self, lines } = app();
  const book = emptyBook();
  self.saveWatching(place("tt1", 1, NOW, 500));
  settled(book, lines, NOW);
  self.saveWatching(place("tt1", 2, NOW + HOUR, 10));
  look(book, lines, NOW + 5 * HOUR);
  assert.deepEqual(book.items["watch|tt1|tt1:1:1"], { at: NOW + HOUR, v: null });
  // Started again on another device in the meantime.
  merge(
    book,
    lines,
    { "watch|tt1|tt1:1:1": { at: NOW + 2 * HOUR, v: row("tt1", 90) } },
    NOW + 5 * HOUR,
  );
  assert.equal(self.watching()[0].episode, 1);
});

test("a title taken off here is dated when that was seen, and a new choice beats a fast clock", () => {
  const { self, lines } = app();
  const book = emptyBook();
  self.saveWatching(place("tt1", 1, NOW - HOUR));
  self.saveWatching(place("tt2", 1, NOW - HOUR));
  settled(book, lines, NOW);
  self.clearWatching("tt1");
  look(book, lines, NOW + 10);
  assert.deepEqual(book.items["watch|tt1|tt1:1:1"], { at: NOW + 10, v: null });
  merge(book, lines, { "watch|tt2|tt2:1:1": { at: NOW + HOUR, v: row("tt2", 90) } }, NOW + 20);
  self.saveWatching(place("tt2", 1, NOW + 1000, 400));
  look(book, lines, NOW + 1000);
  assert.equal(book.items["watch|tt2|tt2:1:1"].at, NOW + HOUR + 1);
});

test("a store that is gone counts once, also when it is written anew before a look", () => {
  held.clear();
  const key = "harbor.sports.esports-teams.v1";
  store(key, []);
  findLost();
  const before = lostAt("esports|");
  held.delete(key);
  findLost();
  store(key, []);
  findLost();
  const at = lostAt("esports|");
  assert.ok(at > before);
  findLost();
  assert.equal(lostAt("esports|"), at);
  held.delete(key);
  findLost();
  assert.ok(lostAt("esports|") > at);
});

test("a store removed on purpose, or moved to the name of a profile, is not a lost one", () => {
  held.clear();
  findLost();
  const before = lostAt("key|addon|");
  store("harbor.installed-addons", []);
  store("harbor.installed-addons.p1", []);
  store("harbor.installed-addons.p2", []);
  findLost();
  held.delete("harbor.installed-addons");
  held.delete("harbor.installed-addons.p2");
  forgetStore("harbor.installed-addons.p2");
  findLost();
  assert.equal(lostAt("key|addon|"), before);
  held.delete("harbor.installed-addons.p1");
  findLost();
  assert.ok(lostAt("key|addon|") > before);
});

for (const how of ["gone", "damaged"])
  test(`what came with the very last sync is not told as taken off when its store is ${how}`, () => {
    const { self, lines } = app();
    const ESPORTS = "harbor.sports.esports-teams.v1";
    self.esports = () => parsed(ESPORTS, []);
    self.toggleEsports = (team) => store(ESPORTS, [...self.esports(), team]);
    const book = emptyBook();
    settled(book, lines, NOW);
    const at = NOW + 1000;
    const incoming: SyncItems = {
      "esports|lol|t1": { at, v: { name: "T1" } },
      "twitch|someone": { at, v: { name: "Someone" } },
      "list|ab": {
        at,
        v: { name: "Mine", items: [{ id: "tt1", type: "movie", name: "A", poster: "" }] },
      },
    };
    merge(book, lines, incoming, at);
    const before = structuredClone(book.items);
    const stores = [ESPORTS, "harbor.sports.live-alerts.v1", "harbor.customlists.v1"];
    for (const key of stores) {
      assert.ok(held.has(key), key);
      if (how === "gone") held.delete(key);
      else held.set(key, '[{"id');
    }
    look(book, lines, NOW + 2000);
    assert.deepEqual(removed(book), []);
    assert.deepEqual(book.items, before);
    assert.equal(self.esports().length, 1);
    assert.equal(self.twitch().length, 1);
    assert.equal(self.lists()[0]?.name, "Mine");
    settled(book, lines, NOW + 3000);
    // Taking one off by hand still counts.
    self.toggleTwitch({ login: "someone", name: "Someone" });
    look(book, lines, NOW + 4000);
    assert.deepEqual(removed(book), ["twitch|someone"]);
  });
