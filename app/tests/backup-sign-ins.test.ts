import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import "./_localstorage-stub.ts";
import { SECRET_NESTED_PATHS, SECRET_SETTING_KEYS } from "../src/lib/settings/secret-fields.ts";

const session = new Map<string, string>();
(globalThis as { sessionStorage?: unknown }).sessionStorage = {
  getItem: (key: string) => session.get(key) ?? null,
  setItem: (key: string, value: string) => void session.set(key, value),
  removeItem: (key: string) => void session.delete(key),
};

const { ALL_SECTION_KEYS, applyBackup, buildBackup, parseBackup, USUAL_SECTIONS } =
  await import("../src/lib/backup.ts");
const { signInsToRepeat, syncFor } = await import("../src/lib/backup-sign-ins.ts");
const { getAllSecrets, setSecret } = await import("../src/lib/secret-store.ts");

type Section = (typeof ALL_SECTION_KEYS)[number];
const ME = "p_a1_b2";
const put = (key: string, value: unknown) =>
  localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
const get = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");
/** Without the Mac's own file for them, the secrets are in localStorage. */
const secret = (key: string) => getAllSecrets()[key] ?? localStorage.getItem(key) ?? "";
const start = () => {
  localStorage.clear();
  session.clear();
  for (const key of Object.keys(getAllSecrets())) setSecret(key, null);
  put("harbor.profiles.v1", {
    activeId: ME,
    profiles: [{ id: ME, name: "Sam", isPrimary: true, settingsLinked: true }],
  });
};
const saved = async (sections: readonly Section[] = USUAL_SECTIONS) =>
  JSON.stringify(await buildBackup([...sections]));
const restore = async (text: string) => {
  const file = parseBackup(text);
  assert.ok(file.ok);
  await applyBackup(file.backup);
};
const without = (...left: Section[]) => USUAL_SECTIONS.filter((key) => !left.includes(key));

/** A made-up sign-in or key in every place that has one. */
const SECRETS: Record<string, unknown> = {
  "trakt.session.v1.p_a1_b2": { access: "MADEUP", refresh: "MADEUP" },
  "simkl.session.v1.p_a1_b2": { access: "MADEUP" },
  "mal.session.v1.p_a1_b2": { access: "MADEUP" },
  "mal.authorization.v1": { verifier: "MADEUP" },
  "anilist.session.v1.p_a1_b2": { access: "MADEUP" },
  "letterboxd.session.v1": { username: "MADEUP" },
  "lastfm.v1.sessionKey": "MADEUP",
  "lastfm.v1.apiSecret": "MADEUP",
  "sports.api-sports.v1": "MADEUP",
  "media-server.token.v1": "MADEUP",
  "media-server.connections.v1": [{ id: "a", url: "http://home.example/MADEUP" }],
  "own-server.token.v1.one": "MADEUP",
  "own-servers.v1": [{ id: "one", kind: "komga", url: "http://u:MADEUP@home.example" }],
  "plex-auth.device.v1": "MADEUP",
  "publicmetadb.session.v1": "MADEUP",
  "refract.key.v1": "MADEUP",
  "nuvio.state.v1": { session: { access_token: "MADEUP" } },
  "nuvio.pin_cache.1": { token: "MADEUP" },
  "nuvio.addons.v1.1": [{ url: "https://addon.example/MADEUP/manifest.json" }],
  "theme-session.one": { token: "MADEUP" },
  "theme-client-id": "MADEUP",
  "tvdb.token.v1": "MADEUP",
  "ebook.google-books-key": "MADEUP",
  "ebook.sources.v1": [{ id: "o", location: "https://opds.example/api/opds/MADEUP" }],
  "remote.key.v1": "MADEUP",
  "plugin.secret.v1.x.y": "MADEUP",
  "settings-secrets.v1.shared": { rdKey: "MADEUP", tmdbKey: "MADEUP" },
  "iptv.credentials.v1": { xt: { username: "MADEUP", password: "MADEUP" } },
  "iptv.stats.v1": { a: { url: "http://tv.example/live/u/MADEUP/1.ts" } },
  "iptv.favorites.v2": [
    { id: "pl1::xt::7", name: "News", url: "http://tv.example/live/u/MADEUP/7.ts" },
  ],
  "iptv.playlists.v1": [
    { id: "xt", kind: "xtream", name: "X", url: "http://***:***@tv.example/get.php" },
    { id: "typed", kind: "m3u", name: "T", url: "http://u:MADEUP@tv.example/a.m3u" },
    { id: "plain", kind: "m3u", name: "P", url: "http://lists.example/a.m3u" },
  ],
  "manga.suwayomi.servers.v1": [
    { id: "s", baseUrl: "http://m.example", auth: { username: "u", password: "MADEUP" } },
  ],
  "manga.sources.v1": [
    { id: "s", kind: "suwayomi", name: "Locked", baseUrl: "http://u:MADEUP@m.example" },
    { id: "k", kind: "opds", name: "Path", baseUrl: "http://m.example/opds/MADEUP" },
    { id: "o", kind: "suwayomi", name: "Open", baseUrl: "http://192.168.1.5:4567" },
  ],
  "manga.resolved.v1": [{ id: "s", baseUrl: "http://u:MADEUP@m.example" }],
  "custom-themes.v1": [{ id: "t", css: "url(https://u:MADEUP@pics.example/a.png)" }],
};
const settings = () => {
  const blob: Record<string, unknown> = {
    ...Object.fromEntries(SECRET_SETTING_KEYS.map((name) => [name, "MADEUP"])),
    uiLanguage: "fr",
    traktAccessToken: "MADEUP",
    traktClientId: "MADEUP",
    letterboxd: { encodedConfig: "MADEUP" },
    iptvPlaylists: [{ id: "a", url: "http://tv.example", xtream: { password: "MADEUP" } }],
    webhooks: Object.fromEntries(SECRET_NESTED_PATHS.map((path) => [path.split(".")[1], "MADEUP"])),
  };
  return blob;
};
const fill = () => {
  start();
  for (const [name, value] of Object.entries(SECRETS)) put(`harbor.${name}`, value);
  put("harbor.settings", settings());
  put("harbor.settings.shared", settings());
};

test("the usual backup has no sign-in or key, and says by name which ones it left out", async () => {
  fill();
  const text = await saved();
  assert.doesNotMatch(text, /MADEUP/);
  const file = JSON.parse(text);
  assert.equal(file.withoutKeys, true);
  for (const name of ["Trakt", "Real-Debrid", "Nuvio", "Live TV", "Suwayomi", "Last.fm"])
    assert.ok(file.leftOut.includes(name), name);
  // What holds none stays: a playlist with a plain address, an open manga server, a favourite.
  const ids = (key: string) => JSON.parse(file.data[key]).map((one: { id: string }) => one.id);
  assert.deepEqual(ids("harbor.iptv.playlists.v1"), ["plain"]);
  assert.deepEqual(ids("harbor.manga.sources.v1"), ["o"]);
  assert.deepEqual(ids("harbor.iptv.favorites.v2"), ["pl1::xt::7"]);
  assert.equal(JSON.parse(file.data["harbor.settings"]).uiLanguage, "fr");
});

test("no name the app stores something under lets a made-up key through", async () => {
  const names = new Set<string>();
  const src = new URL("../src/", import.meta.url);
  for (const path of readdirSync(src, { recursive: true, encoding: "utf8" }))
    if (/\.tsx?$/.test(path))
      for (const [, name] of readFileSync(new URL(path, src), "utf8").matchAll(
        /["'`](harbor\.[\w.-]+)/g,
      ))
        names.add(name);
  names.delete("harbor.profiles.v1");
  names.add("harbor.something.new.v1");
  // Addons and playlists say in the window that an address can hold a login.
  // A theme of one's own only stays out with a login that can be recognised.
  const theirs = /^harbor\.(?:installed-addons|addon|sa\.v1|iptv\.playlists|custom-themes)/;
  start();
  const found: string[] = [];
  for (const name of names) {
    if (theirs.test(name)) continue;
    for (const value of [
      { token: "MADEUP", session: { password: "MADEUP" } },
      { a: { url: "http://tv.example/live/u/MADEUP/1.ts" } },
      [{ apiKey: "MADEUP" }, "https://addon.example/MADEUP/manifest.json"],
      "https://u:MADEUP@tv.example",
      "MADEUP4f9a8b7c6d5e4f3a2b1c",
    ]) {
      if (name === "harbor.settings" || name.startsWith("harbor.settings.")) continue;
      if (value === "MADEUP4f9a8b7c6d5e4f3a2b1c" && !/something/.test(name)) continue;
      put(name, value);
      if ((await saved(without("addons"))).includes("MADEUP")) found.push(name);
      localStorage.removeItem(name);
    }
  }
  assert.deepEqual([...new Set(found)], []);
});

test("nothing that is no sign-in is lost from the usual backup", async () => {
  start();
  const mine: Record<string, unknown> = {
    [`harbor.assistant.chats.v1.${ME}`]: [{ id: "c", text: "What to watch?" }],
    "harbor.dm.appearance.v1": { bubble: "round" },
    "harbor.reminders.v1": [{ id: "tt1", at: 5 }],
    "harbor.search.recent.p_a1_b2": ["lantern bay"],
    "harbor.music.playlistView": "grid",
    "harbor.installed-addons": [{ transportUrl: "https://addon.example/x/manifest.json" }],
    "harbor.pinnedcatalogs.v1": [{ id: "a", base: "https://addon.example/x" }],
  };
  for (const [key, value] of Object.entries(mine)) put(key, value);
  const text = await saved();
  start();
  await restore(text);
  for (const [key, value] of Object.entries(mine))
    assert.deepEqual(typeof value === "string" ? localStorage.getItem(key) : get(key), value, key);
  // A pinned row of an addon follows the addons.
  const { data } = JSON.parse(await saved(without("addons")));
  assert.equal(data["harbor.installed-addons"], undefined);
  assert.equal(data["harbor.pinnedcatalogs.v1"], undefined);
});

test("with the sign-ins chosen everything comes back, also without the settings", async () => {
  fill();
  const all = await saved(ALL_SECTION_KEYS);
  const alone = await saved(["sessions"]);
  for (const text of [all, alone]) {
    assert.equal(JSON.parse(text).withoutKeys, undefined);
    assert.equal(JSON.parse(text).leftOut, undefined);
    start();
    put("harbor.settings", { uiLanguage: "en" });
    await restore(text);
    assert.equal(secret(`harbor.trakt.session.v1.${ME}`).includes("MADEUP"), true);
    assert.equal(get("harbor.nuvio.state.v1").session.access_token, "MADEUP");
    assert.match(secret("harbor.settings-secrets.v1.shared"), /"rdKey":"MADEUP"/);
    assert.deepEqual(signInsToRepeat(), []);
  }
  // Alone, they leave this device's settings, and the logins of its own playlists.
  assert.equal(get("harbor.settings").uiLanguage, "en");
  assert.equal(JSON.parse(alone).data["harbor.iptv.credentials.v1"], undefined);
});

test("after a restore without keys the app knows which sign-ins to do again", async () => {
  fill();
  setSecret("harbor.stremio.session.v1.p_a1_b2", "MADEUP");
  const text = await saved();
  assert.doesNotMatch(text, /MADEUP/);
  start();
  put(`harbor.trakt.session.v1.${ME}`, { access: "mine" });
  await restore(text);
  const names = signInsToRepeat();
  assert.ok(names.includes("Real-Debrid") && names.includes("Nuvio") && names.includes("Stremio"));
  assert.ok(!names.includes("Trakt"));
  assert.deepEqual(get(`harbor.trakt.session.v1.${ME}`), { access: "mine" });
});

test("a file from before, with Xtream logins as a choice of their own, restores as it did", async () => {
  start();
  const file = (sections: string[]) =>
    parseBackup(
      JSON.stringify({
        format: "harbor-backup",
        version: 1,
        sections,
        data: { "harbor.iptv.credentials.v1": '{"xt":{"username":"u","password":"p"}}' },
      }),
    );
  const old = file(["iptv", "iptvCredentials", "sessions"]);
  assert.ok(old.ok);
  assert.deepEqual(old.backup.sections, ["iptv", "sessions"]);
  const only = file(["iptvCredentials"]);
  assert.ok(only.ok);
  // Not a file without a list, for which everything here would be cleared first.
  assert.deepEqual(only.backup.sections, ["sessions"]);
  put("harbor.iptv.viewMode", "grid");
  await applyBackup(only.backup);
  assert.match(secret("harbor.iptv.credentials.v1"), /"password":"p"/);
  assert.equal(localStorage.getItem("harbor.iptv.viewMode"), "grid");
});

test("the account's copy of the addons follows the addons", () => {
  const address = "https://addon.example/MADEUP/manifest.json";
  const sync = {
    account: "",
    lastPullAt: 0,
    revs: {},
    idMap: {},
    queued: [],
    parked: [{ key: "x", value: address, parkedAt: 1 }],
    sections: { [`${ME}:pinned`]: [{ id: "a", base: address }], [`${ME}:nav`]: { order: ["a"] } },
  };
  const chosen =
    (...keys: Section[]) =>
    (key: Section) =>
      keys.includes(key);
  assert.doesNotMatch(JSON.stringify(syncFor(sync, chosen("settings"))), /MADEUP/);
  assert.doesNotMatch(JSON.stringify(syncFor(sync, chosen("sessions"))), /MADEUP/);
  const some = syncFor(sync, chosen("addons"));
  assert.match(JSON.stringify(some?.sections), /MADEUP/);
  assert.deepEqual(some?.parked, []);
  assert.deepEqual(some?.sections[`${ME}:nav`], { order: ["a"] });
  assert.equal(syncFor(sync, chosen("addons", "sessions")), sync);
});

test("the backup before a change of update channel stays complete", async () => {
  fill();
  const file = JSON.parse(JSON.stringify(await buildBackup()));
  assert.equal(file.withoutKeys, undefined);
  assert.deepEqual(file.sections, [...ALL_SECTION_KEYS]);
  for (const name of ["trakt.session.v1.p_a1_b2", "iptv.credentials.v1", "nuvio.state.v1"])
    assert.match(file.data[`harbor.${name}`], /MADEUP/);
});

/** Everything this device has, as it reads it. */
const everything = () => {
  const all = getAllSecrets();
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!;
    all[key] = localStorage.getItem(key)!;
  }
  return Object.fromEntries(
    Object.entries(all).map(([key, text]) => {
      try {
        const { _savedAt, _savedSource, ...value } = JSON.parse(text);
        return [key, Array.isArray(JSON.parse(text)) ? JSON.parse(text) : value];
      } catch {
        return [key, text];
      }
    }),
  );
};
const more: Record<string, unknown> = {
  [`harbor.mangafav.v1.${ME}`]: [
    { id: "md::1", title: "One" },
    { id: "opds-1::http://opds.example/shelf/2", title: "Two" },
  ],
  [`harbor.mangaread.v1.${ME}`]: [{ mangaId: "opds-1::http://opds.example/shelf/2", page: 4 }],
  "harbor.collections.v1": [{ id: "c", name: "C", poster: "https://pictures.example/c.png" }],
  "harbor.installed-addons": [{ transportUrl: "https://addon.example/x/manifest.json" }],
  "harbor.reminders.v1": [{ id: "tt1", poster: "https://pictures.example/1.png" }],
};

test("a restore of this device's own usual backup deletes and changes nothing here", async () => {
  for (const sections of [USUAL_SECTIONS, without("addons"), without("iptv", "manga")]) {
    fill();
    for (const [key, value] of Object.entries(more)) put(key, value);
    const { profiles } = get("harbor.profiles.v1");
    put("harbor.profiles.v1", {
      activeId: ME,
      profiles: [
        { ...profiles[0], shareStremioWith: null, avatar: "https://pictures.example/me.png" },
      ],
    });
    const before = everything();
    await restore(await saved(sections));
    const after = everything();
    for (const key of Object.keys(before)) assert.deepEqual(after[key], before[key], key);
  }
});

test("keys without the settings go to the person they are of", async () => {
  const BEN = "p_c3_d4";
  const two = (open: string) => {
    start();
    put("harbor.profiles.v1", {
      activeId: open,
      profiles: [ME, BEN].map((id) => ({ id, name: id, isPrimary: id === ME })),
    });
  };
  two(ME);
  put(`harbor.settings-secrets.v1.${ME}`, { rdKey: "MADEUP one" });
  put(`harbor.settings-secrets.v1.${BEN}`, { rdKey: "MADEUP two" });
  const text = await saved(["sessions"]);
  for (const open of [ME, BEN]) {
    two(open);
    await restore(text);
    assert.match(secret(`harbor.settings-secrets.v1.${ME}`), /MADEUP one/);
    assert.match(secret(`harbor.settings-secrets.v1.${BEN}`), /MADEUP two/);
  }
  // Two people who aren't here: nobody can tell whose key it would be.
  start();
  put("harbor.profiles.v1", { activeId: "p_e5_f6", profiles: [{ id: "p_e5_f6", name: "E" }] });
  await restore(text);
  assert.equal(secret("harbor.settings-secrets.v1.p_e5_f6"), "");
});

test("keys without the settings never go to another person of the file, and replace no own key", async () => {
  const [ANN, BEN, CAT] = ["p_a1_b1", "p_b1_c1", "p_c1_d1"];
  const TRAKT = "harbor.trakt.session.v1.";
  const KEYS = "harbor.settings-secrets.v1.";
  const people = (open: string, linked: boolean, ...ids: string[]) => {
    start();
    put("harbor.profiles.v1", {
      activeId: open,
      profiles: ids.map((id, at) => ({
        id,
        name: id,
        isPrimary: at === 0,
        settingsLinked: linked,
      })),
    });
  };
  const all = [ANN, BEN, CAT];
  // Two people with an account and a third with only a key.
  people(ANN, false, ...all);
  for (const id of [ANN, BEN]) setSecret(TRAKT + id, `{"access":"file ${id}"}`);
  setSecret(KEYS + CAT, '{"rdKey":"file cat"}');
  const three = await saved(["sessions"]);
  people(BEN, false, BEN);
  setSecret(KEYS + BEN, '{"rdKey":"own"}');
  await restore(three);
  assert.equal(secret(KEYS + BEN), '{"rdKey":"own"}');
  assert.match(secret(TRAKT + BEN), new RegExp(`file ${BEN}`));

  // An account of one and a key of another: whose account it is can't be known.
  people(ANN, false, ...all);
  setSecret(TRAKT + ANN, '{"access":"file ann"}');
  setSecret(KEYS + CAT, '{"rdKey":"file cat"}');
  const two = await saved(["sessions"]);
  people(BEN, false, BEN);
  await restore(two);
  assert.equal(secret(TRAKT + BEN) + secret(KEYS + BEN), "");

  // The key everybody shares fills what is empty for somebody with settings of their own.
  people(ANN, true, ANN);
  setSecret(`${KEYS}shared`, '{"rdKey":"file","tmdbKey":"file"}');
  const shared = await saved(["sessions"]);
  people(BEN, false, BEN);
  setSecret(KEYS + BEN, '{"rdKey":"own"}');
  await restore(shared);
  assert.deepEqual(JSON.parse(secret(KEYS + BEN)), { rdKey: "own", tmdbKey: "file" });

  // One person's file still goes to who is open.
  people(ANN, false, ANN);
  setSecret(KEYS + ANN, '{"rdKey":"file ann"}');
  const one = await saved(["sessions"]);
  people(BEN, false, BEN);
  await restore(one);
  assert.match(secret(KEYS + BEN), /file ann/);
});

test("on a device with other things only what the usual backup can't hold stays", async () => {
  start();
  put("harbor.iptv.playlists.v1", [
    { id: "new", kind: "m3u", name: "N", url: "http://lists.example/n.m3u" },
    { id: "typed", kind: "m3u", name: "From the file", url: "http://lists.example/t.m3u" },
  ]);
  put("harbor.manga.sources.v1", [{ id: "n", kind: "suwayomi", baseUrl: "http://10.0.0.2:4567" }]);
  put("harbor.installed-addons", [{ transportUrl: "https://addon.example/y/manifest.json" }]);
  put(`harbor.mangafav.v1.${ME}`, [{ id: "md::9", title: "Nine" }]);
  const text = await saved();
  fill();
  for (const [key, value] of Object.entries(more)) put(key, value);
  await restore(text);
  const ids = (key: string) => get(key).map((one: { id: string }) => one.id);
  assert.deepEqual(ids("harbor.iptv.playlists.v1").sort(), ["new", "typed", "xt"]);
  const typed = get("harbor.iptv.playlists.v1").find((one: { id: string }) => one.id === "typed");
  assert.equal(typed.name, "From the file");
  assert.deepEqual(ids("harbor.manga.sources.v1").sort(), ["k", "n", "s"]);
  // A restore only adds, so the favourite from here stays next to the one of the file.
  assert.deepEqual(ids(`harbor.mangafav.v1.${ME}`).sort(), [
    "md::1",
    "md::9",
    "opds-1::http://opds.example/shelf/2",
  ]);
  assert.deepEqual(get("harbor.installed-addons"), [
    { transportUrl: "https://addon.example/x/manifest.json" },
    { transportUrl: "https://addon.example/y/manifest.json" },
  ]);
  assert.match(secret("harbor.settings-secrets.v1.shared"), /MADEUP/);
  assert.match(secret("harbor.iptv.credentials.v1"), /MADEUP/);
});

test("a backup with torrents switched off takes back every yes to them here (BUG 758)", async () => {
  const everybody = ["harbor.settings", "harbor.settings.shared", `harbor.settings.${ME}`];
  const yes = { uiLanguage: "fr", torrentYes: true, p2pAutoConsent: true, streamMode: "p2p" };
  for (const off of [{ torrentsDisabled: true }, { directTorrentStream: false }, {}]) {
    start();
    for (const key of everybody.slice(0, 2)) put(key, { uiLanguage: "de", ...off });
    const file = await saved();
    start();
    for (const key of [...everybody, "harbor.settings.p_c3_d4"]) put(key, yes);
    await restore(file);
    const kept = Object.keys(off).length === 0;
    for (const key of [...everybody, "harbor.settings.p_c3_d4"]) {
      for (const name of ["torrentYes", "p2pAutoConsent"])
        assert.equal(get(key)[name] === true, kept, `${key} ${name} ${JSON.stringify(off)}`);
      if (!kept) assert.notEqual(get(key).streamMode, "p2p", key);
    }
    assert.equal(get("harbor.settings").uiLanguage, "de");
  }
});
