import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import type { StoredPlaylist } from "../src/lib/iptv/playlists-store";
import { DEFAULT } from "../src/lib/settings/defaults";
import type { Settings } from "../src/lib/settings/types";
import { emptyBook, look, merge, readBook, type SyncBook } from "../src/lib/tv-link/sync";
import {
  extensionKey,
  extensionLine,
  type SharedExtension,
} from "../src/lib/tv-link/extension-lines";
import { extensionsHere } from "../src/lib/tv-link/extensions-here";
import { addonKey, vaultLines, type SealedAddon } from "../src/lib/tv-link/vault-lines";
import { ofThisStorage } from "../src/lib/tv-link/vault-book";

const NOW = 1_800_000_000_000;
const OLD = "new-before";
const NEW = "new-after";
const ADDON = { url: "https://addon.example/manifest.json", off: false };
const list = (name: string): StoredPlaylist => ({
  id: name,
  name,
  kind: "m3u",
  url: `http://tv.example/${name}.m3u`,
});

/** One device: its secrets hold the book, its web storage the channel lists. */
function device(lists: StoredPlaylist[], keys: Partial<Settings> = {}, addons: SealedAddon[] = []) {
  const self = { lists, addons, settings: { ...DEFAULT, ...keys } as Settings, book: emptyBook() };
  const none = { get: () => null, set: () => {} };
  const lines = vaultLines({
    ready: () => true,
    settings: () => self.settings,
    update: (patch) => void (self.settings = { ...self.settings, ...patch }),
    playlists: () => self.lists,
    playlistKeys: () => new Map(self.lists.map(({ id, name }) => [id, name])),
    addPlaylist: (build) => void self.lists.push(build(`id-${self.lists.length}`)),
    removePlaylist: (id) => void (self.lists = self.lists.filter((held) => held.id !== id)),
    addons: () => self.addons,
    placeAddons: (changes) => {
      for (const [key, value] of Object.entries(changes)) {
        self.addons = self.addons.filter(({ url }) => addonKey(url) !== key);
        if (value) self.addons.push({ url: (value as { url: string }).url, off: false });
      }
    },
    sessions: { trakt: none, simkl: none, anilist: none, mal: none, stremio: none },
    pin: () => null,
    setPin: () => {},
    servers: () => [],
    serversAway: () => false,
    placeServers: () => {},
  });
  /** What goes to the other side: loaded values and removals, as `pick` sends them. */
  const items = () =>
    Object.fromEntries(
      Object.entries(self.book.items).map(([key, item]) => {
        const line = lines.find((one) => key === one.key || key.startsWith(one.key));
        const v = item.v !== null && line?.load ? (line.load(key) ?? "") : item.v;
        return [key, { ...item, v }];
      }),
    );
  const take = (from: ReturnType<typeof items>, now: number) =>
    void merge(
      self.book,
      lines,
      Object.fromEntries(Object.entries(from).filter(([, { v }]) => v !== "")),
      now,
    );
  const restart = (storage: string) =>
    void (self.book = ofThisStorage(readBook(JSON.stringify(self.book)), lines, storage));
  return Object.assign(self, {
    items,
    take,
    restart,
    look: (now: number) => look(self.book, lines, now),
  });
}

const gone = (book: SyncBook) =>
  Object.keys(book.items).filter((key) => book.items[key].v === null);
const names = (lists: StoredPlaylist[]) => lists.map(({ name }) => name).sort();

function pair() {
  const tv = device([list("one"), list("two")], { tmdbKey: "tmdb-key" }, [ADDON]);
  const phone = device([]);
  tv.restart(OLD);
  tv.look(NOW);
  phone.look(NOW);
  phone.take(tv.items(), NOW + 1);
  phone.look(NOW + 2);
  tv.take(phone.items(), NOW + 3);
  assert.deepEqual(names(phone.lists), ["one", "two"]);
  return { tv, phone };
}

test("only the web storage is gone: nothing is told as taken off, and all of it comes back", () => {
  const { tv, phone } = pair();
  // The keys and the book are with the secrets and stay.
  tv.lists = [];
  tv.addons = [];
  tv.restart(NEW);
  tv.look(NOW + 1000);
  assert.deepEqual(gone(tv.book), []);
  phone.take(tv.items(), NOW + 1001);
  assert.deepEqual(names(phone.lists), ["one", "two"]);
  assert.equal(phone.settings.tmdbKey, "tmdb-key");
  assert.equal(phone.addons.length, 1);
  tv.take(phone.items(), NOW + 1002);
  assert.deepEqual(names(tv.lists), ["one", "two"]);
  assert.equal(tv.addons.length, 1);
  // From here on it is an ordinary list again.
  tv.look(NOW + 1003);
  tv.lists = tv.lists.filter(({ name }) => name !== "one");
  tv.look(NOW + 2000);
  assert.deepEqual(gone(tv.book), ["live.list|one"]);
  phone.take(tv.items(), NOW + 2001);
  assert.deepEqual(names(phone.lists), ["two"]);
});

// BUG 638: Android's own backup brings back the web storage, never the keys and the book with them.
test("only the keys are gone: nothing is told as taken off, and they come back from the phone", () => {
  const { tv, phone } = pair();
  tv.settings = { ...tv.settings, tmdbKey: "" };
  tv.book = ofThisStorage(emptyBook(), [], OLD);
  tv.look(NOW + 1000);
  assert.deepEqual(gone(tv.book), []);
  phone.take(tv.items(), NOW + 1001);
  phone.look(NOW + 1002);
  assert.deepEqual(names(phone.lists), ["one", "two"]);
  assert.equal(phone.settings.tmdbKey, "tmdb-key");
  assert.equal(phone.addons.length, 1);
  tv.take(phone.items(), NOW + 1003);
  assert.deepEqual(names(tv.lists), ["one", "two"]);
  assert.equal(tv.settings.tmdbKey, "tmdb-key");
});

test("a restart with the same storage still tells what a person took off", () => {
  const { tv } = pair();
  tv.lists = tv.lists.filter(({ name }) => name !== "two");
  tv.restart(OLD);
  tv.look(NOW + 1000);
  assert.deepEqual(gone(tv.book), ["live.list|two"]);
});

test("what was taken off before stays off after the storage is gone", () => {
  const { tv, phone } = pair();
  tv.lists = tv.lists.filter(({ name }) => name !== "two");
  tv.look(NOW + 1000);
  tv.lists = [];
  tv.restart(NEW);
  tv.look(NOW + 2000);
  assert.deepEqual(gone(tv.book), ["live.list|two"]);
  tv.take(phone.items(), NOW + 2001);
  assert.deepEqual(names(tv.lists), ["one"]);
});

test("a book from an older version goes on in its own storage and starts over in a new one", () => {
  const { tv } = pair();
  delete tv.book.storage;
  assert.deepEqual(ofThisStorage(tv.book, [], "old-x"), { ...tv.book, storage: "old-x" });
  assert.deepEqual(ofThisStorage(tv.book, [], "new-x").marks, {});
});

test("extensions whose database was made anew are not told as taken off", () => {
  const extension = (format: string, id: string): SharedExtension => ({
    format,
    id,
    url: `https://${id}.example/i.json`,
    off: false,
  });
  const manga = extension("aidoku", "m");
  const book = extension("lnreader", "b");
  const all = [manga, book];
  let held = all;
  let placed: string[] = [];
  const start = () => {
    const here = extensionsHere();
    return extensionLine({
      read: () => {
        const of = (format: string) => held.filter((e) => e.format === format).map(extensionKey);
        here.note({ manga: of("aidoku"), ebook: of("lnreader") });
        return held;
      },
      lost: here.lost,
      place: (changes) => void (placed = Object.keys(changes)),
    });
  };
  const state = emptyBook();
  look(state, [start()], NOW);
  held = [book];
  let line = start();
  look(state, [line], NOW + 1000);
  assert.deepEqual(gone(state), []);
  assert.deepEqual(placed, [extensionKey(manga)]);
  held = all;
  look(state, [line], NOW + 2000);
  // Taken off by hand, also the last one of its kind.
  held = [book];
  look(state, [line], NOW + 3000);
  assert.deepEqual(gone(state), [extensionKey(manga)]);
  line = start();
  held = [];
  look(state, [line], NOW + 4000);
  assert.deepEqual(gone(state), [extensionKey(manga)]);
});

test("a storage has one name, and a new one another", async () => {
  const here = await import("../src/lib/tv-link/lost");
  const name = here.storageId();
  assert.ok(name && here.isNewStorage(name));
  assert.equal(here.storageId(), name);
});
