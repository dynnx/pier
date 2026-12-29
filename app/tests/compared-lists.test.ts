import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// Teams, leagues, channels and keys have no notes of what a person took off: the sync compares
// what is here with what was here. So what isn't a person's doing must not look like it is.
globalThis.fetch = (() => Promise.reject(new Error("offline"))) as typeof fetch;
Object.assign(window, { location: { hostname: "localhost", protocol: "http:" } });

const { purgeStremioAccountData } = await import("../src/lib/auth");
const { signOutNuvio } = await import("../src/lib/nuvio/nuvio-auth");
const { DEFAULT } = await import("../src/lib/settings/defaults");
const { emptyBook, look } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { vaultLines } = await import("../src/lib/tv-link/vault-lines");
type SyncStores = Parameters<typeof syncLines>[0];
type VaultStores = Parameters<typeof vaultLines>[0];

const NOW = 1_790_000_000_000;
const SPORTS = "harbor.sports.favourites.v1";
const ESPORTS = "harbor.sports.esports-teams.v1";
const TWITCH = "harbor.sports.live-alerts.v1";
const PLAYLISTS = "harbor.iptv.playlists.v1";
const FAVORITES = "harbor.iptv.favorites.v2";
const GROUPS = "harbor.iptv.groupPrefs.v1";
const MANGA = "harbor.bp.manga.v1";
const SERVERS = "harbor.own-servers.v1";
const ADDONS = "harbor.installed-addons.p1";
const SETTINGS = "harbor.settings.shared";

const channel = { id: "s1::one", name: "One", sourceId: "s1", url: "http://tv.test/1" };
const FULL: Record<string, unknown> = {
  [SPORTS]: {
    personalized: true,
    leagues: ["nba"],
    home: {},
    teams: [{ id: "7", leagueKey: "nba", group: "b", name: "Seven", abbr: "S", logo: "" }],
  },
  [ESPORTS]: [{ game: "lol", id: "t", name: "Team", logo: "" }],
  [TWITCH]: { followed: [{ login: "someone", name: "Someone" }] },
  [PLAYLISTS]: [{ id: "s1", name: "TV", url: "http://tv.test/list.m3u" }],
  [FAVORITES]: [channel],
  [GROUPS]: { s1: { pinned: ["News"], hidden: ["Shop"] } },
  [MANGA]: { language: "nl", autoNext: false, dataSaver: true, modes: { "a:1": "strip" } },
  [SERVERS]: [
    {
      server: { id: "books" },
      shared: {
        kind: "audiobookshelf",
        name: "Books",
        address: "http://books.test",
        username: "me",
        password: "made-up",
        key: "",
        usesKey: false,
      },
    },
  ],
  [ADDONS]: ["https://addon.test/manifest.json"],
  [SETTINGS]: { tmdbKey: "made-up-1234", sportsLeagues: ["nba"] },
};
/** As the real stores do: what is missing or can't be read is empty. */
const read = <T>(key: string, start: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "") as T) ?? start;
  } catch {
    return start;
  }
};
const nothing = () => {};
const settings = () => ({ ...DEFAULT, ...read(SETTINGS, {}) });
const manga = () => ({
  ...{ language: "", autoNext: true, dataSaver: false, modes: {}, directions: {} },
  ...read(MANGA, {}),
});
const playlistKeys = () =>
  new Map(read(PLAYLISTS, [] as { id: string }[]).map((l) => [l.id, "k1"]));
const plain = () =>
  syncLines({
    settings,
    update: nothing,
    sports: () => ({ leagues: [], teams: [], home: {}, ...read(SPORTS, {}) }),
    saveSports: nothing,
    league: () => ({ group: "b" }),
    esports: () => read(ESPORTS, []),
    toggleEsports: nothing,
    twitch: () => read(TWITCH, { followed: [] }).followed,
    toggleTwitch: nothing,
    manga,
    saveManga: nothing,
    playlists: playlistKeys,
    channels: () => [],
    favorites: () => read(FAVORITES, []),
    toggleFavorite: nothing,
    groups: () => read(GROUPS, {}),
    saveGroups: nothing,
    playing: () => null,
  } as unknown as SyncStores).filter(({ key }) =>
    /^(team|league|esports|twitch|live\.|manga\.|sports\.)/.test(key),
  );
const none = { get: () => null, set: nothing };
const sealed = () =>
  vaultLines({
    ready: () => true,
    settings,
    update: nothing,
    playlists: () => read(PLAYLISTS, []),
    playlistKeys,
    addPlaylist: nothing,
    removePlaylist: nothing,
    addons: () => read(ADDONS, [] as string[]).map((url) => ({ url, off: false })),
    placeAddons: nothing,
    sessions: { trakt: none, simkl: none, anilist: none, mal: none, stremio: none },
    pin: () => null,
    setPin: nothing,
    servers: () => read(SERVERS, []),
    serversAway: () => false,
    placeServers: nothing,
  } as unknown as VaultStores);

const removed = (book: ReturnType<typeof emptyBook>) =>
  Object.keys(book.items).filter((key) => book.items[key].v === null);
function start() {
  for (const key of [...Array(localStorage.length)].map((_, i) => localStorage.key(i) ?? ""))
    if (key !== "harbor.tvlink.lost.v1") localStorage.removeItem(key);
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "p1", profiles: [{ id: "p1", isPrimary: true }] }),
  );
  for (const [key, value] of Object.entries(FULL)) localStorage.setItem(key, JSON.stringify(value));
  const books = [emptyBook(), emptyBook()];
  look(books[0], plain(), NOW);
  look(books[1], sealed(), NOW);
  return books;
}
const later = (books: ReturnType<typeof start>) => {
  look(books[0], plain(), NOW + 1000);
  look(books[1], sealed(), NOW + 1000);
  return books.flatMap(removed);
};

test("every compared line has something to lose in these tests", () => {
  const [open, box] = start();
  const names = [...Object.keys(open.items), ...Object.keys(box.items)].join(" ");
  for (const name of [
    "team|",
    "league|",
    "esports|",
    "twitch|",
    "live.fav|",
    "live.group|",
    "manga.layout|",
    "key|tmdb",
    "key|addon|",
    "key|server|",
    "live.list|",
  ])
    assert.ok(names.includes(name), `${name} in ${names}`);
});

for (const key of Object.keys(FULL)) {
  test(`a damaged store takes nothing off elsewhere: ${key}`, () => {
    const books = start();
    localStorage.setItem(key, '{"half');
    assert.deepEqual(later(books), []);
  });
  test(`a missing store takes nothing off elsewhere: ${key}`, () => {
    const books = start();
    localStorage.removeItem(key);
    assert.deepEqual(later(books), []);
  });
}

test("a sign-out takes nothing off elsewhere", async () => {
  const stremio = start();
  purgeStremioAccountData("p1");
  assert.deepEqual(later(stremio), []);
  const nuvio = start();
  localStorage.setItem("harbor.account-provider", "nuvio");
  await signOutNuvio();
  assert.deepEqual(later(nuvio), []);
});

test("what a person empties is still told", () => {
  const books = start();
  localStorage.setItem(ESPORTS, "[]");
  localStorage.setItem(FAVORITES, "[]");
  assert.deepEqual(
    later(books).map((key) => key.split("|")[0]),
    ["esports", "live.fav"],
  );
});
