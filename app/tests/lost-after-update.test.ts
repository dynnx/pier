import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// BUG 651: 1.6.0 noted nothing about its storage, so the first start after an update took it for a
// new one, and the sync's record started over: what was changed there and not sent yet never was.
const { loadSecrets } = await import("../src/lib/secret-store");
const profiles = await import("../src/lib/settings/profile-store");
const { DEFAULT } = await import("../src/lib/settings/defaults");
const store = await import("../src/lib/iptv/playlists-store");
const { materializePlaylistEntry } = await import("../src/lib/iptv/playlist-entry");
await loadSecrets();

type SyncBook = import("../src/lib/tv-link/sync").SyncBook;
type Settings = import("../src/lib/settings/types").Settings;
type VaultStores = import("../src/lib/tv-link/vault-lines").VaultStores;
const ME = "p1";
const NOW = 1_790_000_000_000;
const list = (name: string) =>
  materializePlaylistEntry(name, {
    name,
    kind: "m3u",
    url: `http://m3u.example/${name}?username=bob&password=two`,
    epgUrl: "",
    xtream: { server: "", username: "", password: "" },
  });

// As 1.6.0 left it. The app's own code writes it, before anything of the sync is loaded.
profiles.persistEffective({ ...DEFAULT, tmdbKey: "abcd1234" } as Settings, ME, false);
profiles.writeSettingsSecrets(ME, false, { tmdbKey: "abcd1234", rdKey: "efgh5678" });
store.writePlaylists([list("one"), list("two")]);

const { emptyBook, look, merge, readBook } = await import("../src/lib/tv-link/sync");
const { vaultLines } = await import("../src/lib/tv-link/vault-lines");
const { ofThisStorage } = await import("../src/lib/tv-link/vault-book");
const { isNewStorage, storageId } = await import("../src/lib/tv-link/lost");

function device(settings: Partial<Settings>, lists = store.readPlaylists()) {
  const self = { settings: { ...DEFAULT, ...settings } as Settings, lists, book: emptyBook() };
  const none = { get: () => null, set: () => {} };
  const lines = vaultLines({
    ready: () => true,
    settings: () => self.settings,
    update: (patch: Partial<Settings>) => void (self.settings = { ...self.settings, ...patch }),
    playlists: () => self.lists,
    playlistKeys: () => new Map(self.lists.map(({ id, name }) => [id, name])),
    addPlaylist: (build) => {
      const list = build(`id-${self.lists.length}`);
      self.lists = [...self.lists.filter(({ id }) => id !== list.id), list];
    },
    removePlaylist: (id) => void (self.lists = self.lists.filter((held) => held.id !== id)),
    addons: () => null,
    placeAddons: () => {},
    sessions: { trakt: none, simkl: none, anilist: none, mal: none, stremio: none },
    pin: () => null,
    setPin: () => {},
    servers: () => [],
    serversAway: () => false,
    placeServers: () => {},
  } as unknown as VaultStores);
  const items = () =>
    Object.fromEntries(
      Object.entries(self.book.items).flatMap(([key, item]) => {
        const line = lines.find((one) => key === one.key || key.startsWith(one.key));
        const v = item.v !== null && line?.load ? line.load(key) : item.v;
        return v === undefined ? [] : [[key, { ...item, v }]];
      }),
    );
  return Object.assign(self, { lines, items });
}

test("what was changed on 1.6.0 and not sent reaches the others after the update", () => {
  assert.equal(isNewStorage(storageId()!), false);
  const here = device(profiles.readSettingsSecrets(ME, false));
  const phone = device(here.settings, [...here.lists]);
  look(here.book, here.lines, NOW);
  merge(phone.book, phone.lines, here.items(), NOW);
  look(phone.book, phone.lines, NOW + 1);
  // On 1.6.0, just before it was closed for the update.
  here.settings = { ...here.settings, tmdbKey: "changed99" };
  here.lists = here.lists.filter(({ name }) => name !== "one");
  // The first start of the new version, with the record that 1.6.0 kept.
  const kept: SyncBook = readBook(JSON.stringify(here.book));
  assert.equal(kept.storage, undefined);
  here.book = ofThisStorage(kept, here.lines);
  look(here.book, here.lines, NOW + 1000);
  merge(phone.book, phone.lines, here.items(), NOW + 1001);
  merge(here.book, here.lines, phone.items(), NOW + 1002);
  for (const { settings, lists } of [here, phone]) {
    assert.equal(settings.tmdbKey, "changed99");
    assert.equal(settings.rdKey, "efgh5678");
    assert.deepEqual(
      lists.map(({ name }) => name),
      ["two"],
    );
  }
});
