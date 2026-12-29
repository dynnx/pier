import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import "./_localstorage-stub.ts";
import { SECRET_NESTED_PATHS, SECRET_SETTING_KEYS } from "../src/lib/settings/secret-fields.ts";

const { applyBackup, buildPhoneBackup, parseBackup } = await import("../src/lib/backup.ts");

const ME = "p_a1_b2";
const OTHER = "p_c3_d4";
const put = (key: string, value: unknown) =>
  localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
const get = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");
const roster = (activeId: string, ...ids: string[]) => ({
  activeId,
  profiles: ids.map((id, i) => ({
    id,
    name: id,
    isPrimary: i === 0,
    settingsLinked: true,
    shareStremioWith: null,
  })),
});
/** The file as it reaches the phone, and as it comes back. */
const saved = async () => JSON.stringify(await buildPhoneBackup());
const restore = async (text: string) => {
  const file = parseBackup(text);
  assert.ok(file.ok);
  await applyBackup(file.backup);
};
const start = () => {
  localStorage.clear();
  put("harbor.profiles.v1", roster(ME, ME));
};

/** Every name the app stores something under, from the source itself. */
function everyKey(): string[] {
  const names = new Set<string>();
  const src = new URL("../src/", import.meta.url);
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" }))
    if (/\.tsx?$/.test(file))
      for (const [, name] of readFileSync(new URL(file, src), "utf8").matchAll(
        /["'`](harbor\.[\w.-]+)/g,
      ))
        names.add(name);
  return [...names].filter((name) => name !== "harbor.profiles.v1");
}

test("no made-up key or login in an address gets into the phone's file, whatever holds it", async () => {
  const keys = everyKey();
  assert.ok(keys.length > 500);
  for (const [i, key] of keys.entries()) {
    start();
    const word = `MADEUP${i}`;
    const holds = {
      id: "one",
      token: word,
      access_token: word,
      apiKey: word,
      session: { refresh_token: word },
      xtream: { username: "u", password: word },
      url: `http://tv.example/live/u/${word}/1.ts`,
      transportUrl: `https://addon.example/debrid=${word}/manifest.json`,
      poster: `https://api.ratingposterdb.com/${word}/imdb/poster-default/tt1.jpg`,
      note: `look at https://u:${word}@tv.example`,
      back: encodeURIComponent(`https://tv.example/?key=${word}`),
      [`https://addon.example/${word}/manifest.json`]: true,
    };
    for (const name of [key, `${key}.${ME}`, `${key}${ME}`]) {
      for (const value of [holds, [holds, holds.url], { a: { b: [holds] } }]) {
        put(name, value);
        assert.ok(!(await saved()).includes(word), `${name}: ${JSON.stringify(value)}`);
      }
      put(name, holds.url);
      assert.ok(!(await saved()).includes(word), name);
      localStorage.removeItem(name);
    }
  }
});

test("no sign-in or key goes along as plain text, nor what the app stores tomorrow", async () => {
  start();
  const names = `trakt.session.v1 simkl.session.v1 mal.session.v1 anilist.session.v1
    letterboxd.session.v1 lastfm.v1 lastfm.v1.sessionKey lastfm.v1.apiSecret sports.api-sports.v1
    media-server.token.v1 own-server.token.v1.x own-servers.v1 media-server.connections.v1
    plex-auth.device.v1 publicmetadb.session.v1 refract.key.v1 settings-secrets.v1.shared
    iptv.credentials.v1 iptv.playlists.v1 iptv.stats.v1 nuvio.state.v1 nuvio.state nuvio.addons.v1.1
    nuvio.pin_cache.1 nuvio.sync_client_id installed-addons installed-addons.nuvio-1 theme-session
    theme-session.x theme-client-id tvdb.token.v1 ebook.google-books-key remote.key.v1
    plugin.secret.v1.x.y stremio.session.v1.x stremio.write-queue.v1 auth.x github.session.v1
    github.seal.v1 pin.v1.x tvlink.identity.v1 tvlink.vault.v1.x tvlink.harbors.v1 subling.link.v1
    manga.sources.v1 manga.suwayomi.servers.v1 ebook.sources.v1 novel.sources.v1
    something.new.v1 settings-more.v1 iptv.new.v1 player.new.v1 manga.new.v1`.split(/\s+/);
  for (const name of names) put(`harbor.${name}`, `MADEUP ${name}`);
  const secrets = Object.fromEntries(SECRET_SETTING_KEYS.map((name) => [name, `MADEUP ${name}`]));
  const blob: Record<string, unknown> = {
    ...secrets,
    uiLanguage: "fr",
    somethingNew: "MADEUP new setting",
    traktAccessToken: "MADEUP",
    traktRefreshToken: "MADEUP",
    traktClientId: "MADEUP",
    togetherCfAccountId: "MADEUP",
    togetherRelayUrl: "MADEUP.example",
    remoteStreamServerUrl: "MADEUP.example",
    posterBaseUrl: "https://posters.example/MADEUP",
    mpvExtraOptions: "http-header-fields=MADEUP",
    playerExternalMpvArgs: "--password=MADEUP",
    customJs: "MADEUP",
    letterboxd: { encodedConfig: "MADEUP" },
    iptvPlaylists: [{ id: "a", name: "A", url: "http://MADEUP", xtream: { password: "MADEUP" } }],
    webhooks: {},
    homeRows: { order: ["a"], customSources: [{ url: "https://addon.example/MADEUP/x" }] },
  };
  for (const path of SECRET_NESTED_PATHS)
    (blob.webhooks as Record<string, string>)[path.split(".")[1]] = `MADEUP ${path}`;
  for (const key of ["harbor.settings", "harbor.settings.shared", `harbor.settings.${ME}`])
    put(key, blob);
  const text = await saved();
  assert.doesNotMatch(text, /MADEUP/);
  assert.match(text, /\\"uiLanguage\\":\\"fr\\"/);
});

test("lists, places and pictures still go along", async () => {
  start();
  const poster = "https://image.tmdb.org/t/p/w500/abc.jpg";
  const list = [{ id: "tt1", name: "Lantern Bay", poster, url: "https://x.example/1" }];
  put(`harbor.watchlist.v1.${ME}`, list);
  put(`harbor.resume.${ME}`, { tt1: { ms: 5, t: 1 } });
  put("harbor.iptv.viewMode", "grid");
  await restore(await saved().then((text) => (start(), text)));
  assert.deepEqual(get(`harbor.watchlist.v1.${ME}`), [{ id: "tt1", name: "Lantern Bay", poster }]);
  assert.deepEqual(get(`harbor.resume.${ME}`), { tt1: { ms: 5, t: 1 } });
  assert.equal(localStorage.getItem("harbor.iptv.viewMode"), "grid");
});

test("a favourite channel goes without its address, and only when its name for it holds none", async () => {
  start();
  const favourite = (id: string) => ({
    id,
    name: "News",
    logo: null,
    group: null,
    url: "http://tv.example/live/u/MADEUP/7.ts",
    tvgId: null,
    sourceId: "pl1",
  });
  put("harbor.iptv.favorites.v2", [favourite("pl1::xt::7"), favourite("http://x/MADEUP::a::1")]);
  put("harbor.iptv.stats.v1", { "pl1::xt::7": favourite("pl1::xt::7") });
  const text = await saved();
  assert.doesNotMatch(text, /MADEUP/);
  start();
  await restore(text);
  // The channel list fills the address in again (`hydrate`) for a favourite it knows by id.
  const { url: _, ...rest } = favourite("pl1::xt::7");
  assert.deepEqual(get("harbor.iptv.favorites.v2"), [rest]);
});

test("restoring leaves every sign-in, key and playlist of this device as it is", async () => {
  start();
  put("harbor.settings", { uiLanguage: "fr", togetherRelayUrl: "wss://old.example" });
  put("harbor.settings.shared", { uiLanguage: "fr", togetherRelayUrl: "wss://old.example" });
  const text = await saved();
  localStorage.clear();
  put("harbor.profiles.v1", roster(OTHER, OTHER, "p_no_one"));
  const mine: Record<string, unknown> = {
    [`harbor.auth.${OTHER}`]: { authKey: "k" },
    [`harbor.trakt.session.v1.${OTHER}`]: { access: "k" },
    "harbor.nuvio.state.v1": { session: { access_token: "k" } },
    "harbor.iptv.playlists.v1": [{ id: "pl", url: "http://tv.example/u/p" }],
    "harbor.installed-addons": [{ transportUrl: "https://addon.example/k/manifest.json" }],
    "harbor.settings-secrets.v1.shared": { rdKey: "k" },
    "harbor.account-provider": "nuvio",
  };
  for (const [key, value] of Object.entries(mine)) put(key, value);
  const settings = {
    uiLanguage: "en",
    accountProvider: "nuvio",
    togetherRelayUrl: "wss://mine.example",
    iptvPlaylists: [{ id: "pl", url: "http://tv.example/u/p" }],
  };
  put("harbor.settings", settings);
  put("harbor.settings.shared", settings);
  await restore(text);
  for (const [key, value] of Object.entries(mine))
    assert.deepEqual(typeof value === "string" ? localStorage.getItem(key) : get(key), value, key);
  for (const key of ["harbor.settings", "harbor.settings.shared"]) {
    const now = get(key);
    assert.equal(now.uiLanguage, "fr", key);
    for (const name of ["accountProvider", "togetherRelayUrl", "iptvPlaylists"] as const)
      assert.deepEqual(now[name], settings[name], `${key} ${name}`);
    assert.equal(now._leftOut, undefined);
  }
  // Everybody who was here still is, the empty one as well (BUG 147).
  const people = get("harbor.profiles.v1").profiles;
  assert.deepEqual(
    people.map((p: { id: string; isPrimary: boolean }) => [p.id, p.isPrimary]),
    [
      [ME, true],
      [OTHER, false],
      ["p_no_one", false],
    ],
  );
});

test("a phone's file from before still restores as it did", async () => {
  start();
  const old = {
    format: "harbor-backup",
    version: 1,
    app: "1.6.0",
    exportedAt: "2026-12-20T10:00:00.000Z",
    sections: ["settings", "profiles", "watchlist", "iptv", "other"],
    data: {
      "harbor.profiles.v1": JSON.stringify(roster(OTHER, OTHER)),
      "harbor.settings": JSON.stringify({ uiLanguage: "fr" }),
      "harbor.settings.shared": JSON.stringify({ uiLanguage: "fr" }),
      [`harbor.watchlist.v1.${OTHER}`]: "[]",
      "harbor.iptv.playlists.v1": '[{"id":"pl","url":"http://tv.example/list.m3u"}]',
    },
  };
  await restore(JSON.stringify(old));
  assert.equal(get("harbor.settings").uiLanguage, "fr");
  assert.equal(get("harbor.profiles.v1").activeId, OTHER);
  assert.equal(get("harbor.iptv.playlists.v1")[0].id, "pl");
  assert.equal(localStorage.getItem(`harbor.watchlist.v1.${OTHER}`), "[]");
});

test("an address without http:// is one as well, and a name with a dot or a slash is not", async () => {
  const addresses = [
    "tv.example:8080/live/u/MADEUP/1.ts",
    "//tv.example/live/u/MADEUP/1.ts",
    "tv.example/MADEUP/1.ts",
    "tv.example?token=MADEUP",
    "192.168.1.5:8080/u/MADEUP",
    "192.168.1.5/u/MADEUP",
    "homeserver:8080/MADEUP",
    "localhost/MADEUP",
    "u:MADEUP@tv.example",
    "%2F%2Ftv.example%2FMADEUP",
    "look at tv.example/MADEUP",
    "pl1::tv.example:8080/live/u/MADEUP/1.ts::0",
  ];
  const names = [
    "AC/DC",
    "Fate/stay night",
    "Vol. 2/3",
    "1.5/2",
    "Who? Me.",
    "S.T.A.L.K.E.R.",
    "12:30/13:30",
    "Re:Zero",
    "comics::one-piece/chapter-1.5/en",
    "/Volumes/Films.old/My tv.shows/a.mkv",
    "C:/Films/My tv.shows/a.mkv",
    "image/png",
    "2026-12-22T10:00:00.000Z",
  ];
  start();
  put("harbor.collections.v1", [
    ...addresses.map((name, i) => ({ id: `a${i}`, name, url: name })),
    ...addresses.map((id) => ({ id, name: "x" })),
    ...names.map((name) => ({ id: name, name })),
  ]);
  put("harbor.iptv.favorites.v2", [{ id: "pl::xt::1", name: "News", url: "tv/MADEUP" }]);
  const text = await saved();
  assert.doesNotMatch(text, /MADEUP/);
  const kept = JSON.parse(JSON.parse(text).data["harbor.collections.v1"]);
  assert.deepEqual(
    kept.slice(addresses.length),
    names.map((name) => ({ id: name, name })),
  );
});

/** Things that such a file can't hold, or only in part. */
const picture = "https://pictures.example/me.png";
const mine = (): Record<string, unknown> => ({
  "harbor.profiles.v1": {
    activeId: ME,
    profiles: [
      { id: ME, name: "Sam", isPrimary: true, shareStremioWith: null, avatar: picture },
      { id: OTHER, name: "Kim", isPrimary: false, shareStremioWith: ME, avatar: null },
    ],
  },
  [`harbor.mangafav.v1.${ME}`]: [
    { id: "md::1", title: "One" },
    { id: "opds-1::http://opds.example/shelf/2", title: "Two" },
    { id: "md::3", title: "Three", cover: "https://covers.example/3.jpg" },
  ],
  [`harbor.mangaread.v1.${ME}`]: [
    { mangaId: "opds-1::http://opds.example/shelf/2", page: 4, updatedAt: 2 },
    { mangaId: "md::1", page: 1, updatedAt: 1 },
  ],
  [`harbor.mangaread.chapters.v1.${ME}`]: {
    "md::1": ["c1"],
    "opds-1::http://opds.example/shelf/2": ["http://opds.example/shelf/2/1"],
  },
  "harbor.collections.v1": [
    { id: "c", name: "C", poster: picture, items: [{ id: "tt1", poster: picture }] },
  ],
  "harbor.iptv.favorites.v2": [
    { id: "pl1::xt::7", name: "News", url: "http://tv.example/live/u/p/7.ts" },
    { id: "http://tv.example/u/p::a::1", name: "Odd", url: "http://tv.example/live/u/p/8.ts" },
  ],
  "harbor.iptv.pins.v1": ["pl1::xt::7", "http://tv.example/u/p::a::1"],
  "harbor.iptv.hiddenChannels.v1": { "http://tv.example/u/p::a::1": true, "pl1::xt::9": true },
  "harbor.watchlist.v1.p_a1_b2": [{ id: "tt1", name: "Lantern Bay" }],
});

test("a restore of this device's own file changes nothing here", async () => {
  start();
  for (const [key, value] of Object.entries(mine())) put(key, value);
  const settings = { uiLanguage: "fr", homeRows: { customSources: [{ url: picture }] } };
  put("harbor.settings.shared", settings);
  await restore(await saved());
  for (const [key, value] of Object.entries(mine())) assert.deepEqual(get(key), value, key);
  const { _savedAt, _savedSource, ...now } = get("harbor.settings.shared");
  assert.deepEqual(now, settings);
});

test("manga history in parts keeps what the file could not hold as well", async () => {
  start();
  const key = `harbor.mangaread.v1.${ME}`;
  const list = mine()[key] as object[];
  put(key, { sharded: 1 });
  for (let i = 0; i < 32; i++)
    put(`${key}.bucket.${i}`, i === 3 ? [list[0]] : i === 9 ? [list[1]] : []);
  await restore(await saved());
  assert.deepEqual(get(key), list);
  assert.equal(localStorage.getItem(`${key}.bucket.3`), null);
});

test("on a device with other things the file only adds, and what it can't hold stays", async () => {
  start();
  put(`harbor.mangafav.v1.${ME}`, [{ id: "md::1", title: "From the file" }, { id: "md::9" }]);
  put("harbor.collections.v1", [{ id: "c", name: "New name", items: [{ id: "tt2" }] }]);
  put("harbor.iptv.favorites.v2", [
    { id: "pl1::xt::7", name: "Cartoons", url: "http://two.example/7" },
  ]);
  put("harbor.profiles.v1", {
    activeId: ME,
    profiles: [{ id: ME, name: "Sam", isPrimary: true, avatar: "https://other.example/a.png" }],
  });
  const text = await saved();
  start();
  for (const [key, value] of Object.entries(mine())) put(key, value);
  // Could have been in a file, but the file says that its own was left out.
  const known = "https://image.tmdb.org/t/p/w500/me.jpg";
  const roster = mine()["harbor.profiles.v1"] as { profiles: object[] };
  put("harbor.profiles.v1", { ...roster, profiles: [{ ...roster.profiles[0], avatar: known }] });
  await restore(text);
  const [back, ...own] = get(`harbor.mangafav.v1.${ME}`);
  assert.equal(back.id, "md::9");
  assert.deepEqual(own, mine()[`harbor.mangafav.v1.${ME}`]);
  // Neither says when it was changed: the one here counts, and the file's titles are added.
  const [collection] = get("harbor.collections.v1");
  assert.deepEqual(
    [collection.name, collection.poster, collection.items.map(({ id }: { id: string }) => id)],
    ["C", picture, ["tt1", "tt2"]],
  );
  // Never another channel's address under this name: the one here stays whole.
  assert.deepEqual(get("harbor.iptv.favorites.v2"), mine()["harbor.iptv.favorites.v2"]);
  assert.equal(get("harbor.profiles.v1").profiles[0].avatar, known);
});

test("a large picture or long text doesn't hold the file up", async () => {
  start();
  const poster = `data:image/svg+xml,<svg>${"a-b.c".repeat(40_000)}</svg>`;
  put("harbor.collections.v1", [{ id: "c", name: "C", poster, note: "a-b.c:".repeat(40_000) }]);
  const began = performance.now();
  const text = await saved();
  assert.ok(performance.now() - began < 1000);
  assert.ok(text.includes("a-b.ca-b.c"));
});
