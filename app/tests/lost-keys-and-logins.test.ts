import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// BUG 624: the keys and the playlist logins are kept apart from the settings and the lists. On a
// server each is a file of its own, so one can be lost while the sync's record is still there.
const { IPTV_CREDENTIALS_KEY, loadSecrets } = await import("../src/lib/secret-store");
const profiles = await import("../src/lib/settings/profile-store");
const { settingsSecretsKey } = await import("../src/lib/settings/secret-fields");
const { DEFAULT } = await import("../src/lib/settings/defaults");
const store = await import("../src/lib/iptv/playlists-store");
const { materializePlaylistEntry } = await import("../src/lib/iptv/playlist-entry");
const { playlistKeys, preparePlaylistKeys } = await import("../src/lib/tv-link/playlist-key");
const { look, merge, emptyBook } = await import("../src/lib/tv-link/sync");
const { findLost } = await import("../src/lib/tv-link/lost");
const { vaultLines } = await import("../src/lib/tv-link/vault-lines");
type SyncBook = import("../src/lib/tv-link/sync").SyncBook;
type SyncItems = import("../src/lib/tv-link/sync").SyncItems;
type Settings = import("../src/lib/settings/types").Settings;
type VaultStores = import("../src/lib/tv-link/vault-lines").VaultStores;

// Outside the desktop app this ends at once, and the secrets stay in localStorage.
await loadSecrets();

const ME = "p1";
const KEYS = settingsSecretsKey(ME, false);
const NOW = 1_790_000_000_000;

const lines = () =>
  vaultLines({
    ready: () => true,
    settings: () => ({ ...DEFAULT, ...profiles.readSettingsSecrets(ME, false) }),
    update: (patch: Partial<Settings>) =>
      profiles.writeSettingsSecrets(ME, false, patch as Record<string, string>),
    playlists: store.readPlaylists,
    playlistKeys: () => playlistKeys(store.readPlaylists()),
    keyLost: profiles.keyLost,
    addPlaylist: (build) => {
      const list = build("new");
      const lists = store.readPlaylists();
      store.writePlaylists(
        lists.some(({ id }) => id === list.id)
          ? lists.map((held) => (held.id === list.id ? list : held))
          : [...lists, list],
      );
    },
    removePlaylist: (id) =>
      void store.writePlaylists(store.readPlaylists().filter((list) => list.id !== id)),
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

const round = async (book: SyncBook, now: number) => {
  await preparePlaylistKeys(store.readPlaylists());
  look(book, lines(), now);
};
const gone = (book: SyncBook) =>
  Object.keys(book.items).filter((key) => book.items[key].v === null);

const xtream = { server: "http://tv.example", username: "ann", password: "one" };
const blank = { server: "", username: "", password: "" };
const LISTS = [
  materializePlaylistEntry("a", {
    name: "Home",
    kind: "xtream",
    url: "",
    epgUrl: "",
    xtream,
  }),
  materializePlaylistEntry("b", {
    name: "Other",
    kind: "m3u",
    url: "http://m3u.example/get?username=bob&password=two",
    epgUrl: "",
    xtream: blank,
  }),
];

/** This device after a sync, and what the others have on GitHub. */
async function start(): Promise<{ book: SyncBook; others: SyncItems }> {
  localStorage.clear();
  findLost();
  const book = emptyBook();
  localStorage.setItem(
    profiles.PROFILES_KEY,
    JSON.stringify({ profiles: [{ id: ME, settingsLinked: false }], activeId: ME }),
  );
  profiles.writeSettingsSecrets(ME, false, { tmdbKey: "abcd1234", rdKey: "efgh5678" });
  store.writePlaylists(LISTS);
  await round(book, NOW);
  const others: SyncItems = {};
  for (const line of lines())
    for (const key of Object.keys(line.read() ?? {}))
      others[key] = { at: book.items[key].at, v: line.load!(key)! };
  assert.equal(Object.keys(others).filter((key) => key.startsWith("live.list|")).length, 2);
  assert.ok(others["key|tmdb"] && others["key|debrid|realdebrid"]);
  return { book, others };
}

const DAMAGE: Record<string, (key: string) => void> = {
  missing: (key) => localStorage.removeItem(key),
  "half-written": (key) => localStorage.setItem(key, localStorage.getItem(key)!.slice(0, -5)),
};

for (const [how, damage] of Object.entries(DAMAGE)) {
  test(`keys ${how}: nothing is told as removed, and they come back`, async () => {
    const { book, others } = await start();
    damage(KEYS);
    await round(book, NOW + 1000);
    assert.deepEqual(gone(book), []);
    merge(book, lines(), others, NOW + 2000);
    assert.deepEqual(profiles.readSettingsSecrets(ME, false), {
      tmdbKey: "abcd1234",
      rdKey: "efgh5678",
    });
  });

  test(`playlist logins ${how}: no list is told as removed, and each gets its own back`, async () => {
    const { book, others } = await start();
    damage(IPTV_CREDENTIALS_KEY);
    await round(book, NOW + 1000);
    assert.deepEqual(gone(book), []);
    merge(book, lines(), others, NOW + 2000);
    assert.deepEqual(
      store.readPlaylists().map(({ id, url, xtream: login }) => [id, url, login?.username]),
      LISTS.map(({ id, url, xtream: login }) => [id, url, login?.username]),
    );
    await round(book, NOW + 3000);
    assert.deepEqual(gone(book), []);
  });
}

test("one login of two missing: that list gets it back, one taken off by hand is told", async () => {
  const { book, others } = await start();
  const logins = JSON.parse(localStorage.getItem(IPTV_CREDENTIALS_KEY)!);
  delete logins.b;
  localStorage.setItem(IPTV_CREDENTIALS_KEY, JSON.stringify(logins));
  const lists = store.readPlaylists();
  assert.notEqual(lists[1].url, LISTS[1].url);
  store.writePlaylists([lists[1]]);
  await round(book, NOW + 1000);
  const told = gone(book);
  assert.equal(told.length, 1);
  const home = Object.keys(others).find(
    (key) => (others[key].v as { name?: string } | null)?.name === "Home",
  );
  assert.deepEqual(told, [home]);
  merge(book, lines(), others, NOW + 2000);
  await round(book, NOW + 3000);
  assert.deepEqual(
    store.readPlaylists().map(({ id, url }) => [id, url]),
    [["b", LISTS[1].url]],
  );
  assert.deepEqual(gone(book), told);
});

test("one key of two missing: it comes back, one taken off by hand is told", async () => {
  const { book, others } = await start();
  const keys = JSON.parse(localStorage.getItem(KEYS)!);
  delete keys.rdKey;
  localStorage.setItem(KEYS, JSON.stringify(keys));
  profiles.writeSettingsSecrets(ME, false, { tmdbKey: "" });
  await round(book, NOW + 1000);
  assert.deepEqual(gone(book), ["key|tmdb"]);
  merge(book, lines(), others, NOW + 2000);
  await round(book, NOW + 3000);
  assert.deepEqual(profiles.readSettingsSecrets(ME, false), { rdKey: "efgh5678" });
  assert.deepEqual(gone(book), ["key|tmdb"]);
  profiles.writeSettingsSecrets(ME, false, { rdKey: "" });
  await round(book, NOW + 4000);
  assert.ok(gone(book).includes("key|debrid|realdebrid"));
});

test("the last keys and the last lists taken off by hand are still told", async () => {
  const { book } = await start();
  profiles.writeSettingsSecrets(ME, false, { tmdbKey: "", rdKey: "" });
  store.writePlaylists([]);
  findLost();
  await round(book, NOW + 1000);
  const told = gone(book);
  assert.ok(told.includes("key|tmdb") && told.includes("key|debrid|realdebrid"));
  assert.equal(told.filter((key) => key.startsWith("live.list|")).length, 2);
  await round(book, NOW + 2000);
  assert.deepEqual(gone(book), told);
});
