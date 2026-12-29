// BUG 643: what Android backs up to Google holds no sign-in, and is enough to start again with.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { loadDurableStore } from "../src/lib/durable-store.ts";
import { forGoogleBackup } from "../src/lib/google-backup.ts";
import { getAllSecrets, loadSecrets } from "../src/lib/secret-store.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import { loadStoredSettings } from "../src/lib/settings/load.ts";
import { restoredAt } from "../src/lib/tv-link/cleared.ts";

const KEY = "s3cr3tMadeUp4711abcdefgh";
const text = JSON.stringify;
const WITH_KEYS: Record<string, string> = {
  "harbor.auth.alex": text({ authKey: KEY, user: { _id: "u" } }),
  "harbor.nuvio.state.v1": text({ session: { access_token: KEY, refresh_token: KEY } }),
  "harbor.letterboxd.session.v1.alex": text({ token: KEY }),
  "harbor.theme-session.alex": KEY,
  "harbor.manga.suwayomi.servers.v1": text([{ url: "http://nas.example", password: KEY }]),
  "harbor.ebook.google-books-key": KEY,
  "harbor.tvdb.token.v1": KEY,
  "harbor.remote.key.v1": KEY,
  "harbor.plugin.secret.v1.x": KEY,
  "harbor.mal.authorization.v1": text({ verifier: KEY }),
  "harbor.iptv.playlists.v1": text([{ id: "a", url: `http://tv.example/${KEY}/list.m3u` }]),
  "harbor.addons.disabled.alex": text([`https://one.example/${KEY}/manifest.json`]),
  "harbor.addonOrder": text([`https://one.example/${KEY}/manifest.json`]),
  "harbor.addonOrderBackups": text([{ urls: [`https://one.example/${KEY}/manifest.json`] }]),
  "harbor.addons.waiting.v1.alex": text({ account: "u", changes: [{ url: `https://x/${KEY}` }] }),
  "harbor.addon_origins.v1": text({ [`https://one.example/${KEY}`]: "stremio" }),
  "harbor.nuvio.addons.v1.u.slot.1": text([{ url: `https://one.example/${KEY}/manifest.json` }]),
  [`harbor.nuvio.manifest_cache.v1.https://one.example/${KEY}/manifest.json`]: text({ id: "a" }),
  "harbor.pinnedcatalogs.v1": text([{ id: "p", url: `https://one.example/${KEY}/manifest.json` }]),
  "harbor.sports.sources.v1": text([{ url: `https://tv.example/${KEY}/live.m3u8` }]),
  "harbor.stremio.write-queue.v1": text([{ authKey: KEY }]),
  "harbor.media-server.token.v1.alex.a": KEY,
};
const PLAIN = "https://addon.example/manifest.json";
const addon = (transportUrl: string) => ({
  id: "a",
  transportUrl,
  installedAt: 1,
  manifest: { id: "a", name: "A", logo: `https://one.example/${KEY}.png` },
});
const STORED: Record<string, string> = {
  ...WITH_KEYS,
  "harbor.profiles.v1": text({
    profiles: [
      { id: "alex", name: "Alex", isPrimary: true },
      { id: "kim", name: "Kim", kidMode: { age: 7 } },
    ],
    activeId: "alex",
  }),
  "harbor.settings": text({ ...DEFAULT, uiLanguage: "de", tmdbKey: KEY }),
  "harbor.nuvio.kid.2": text({ age: 7, pinHash: "0".repeat(64) }),
  "harbor.watchlist.v1.alex": text(["tt0000001"]),
  "harbor.localcw.v1.alex": text([{ id: "tt0000002", name: "A film", position: 60 }]),
  "harbor.customlists.v1.alex": text([{ id: "l", name: "Films" }]),
  "harbor.tvlink.id": "this-device",
  "harbor.tvlink.sync.v1.alex": text({ items: {} }),
  "harbor.installed-addons.alex": text([
    addon(PLAIN),
    addon(`https://one.example/${KEY}/manifest.json`),
    addon(`https://${KEY.toLowerCase()}.example/manifest.json`),
    addon(`https://one.example/manifest.json?token=${KEY}`),
  ]),
};

test("no key, sign-in or address with one gets into the file, everything else does", () => {
  const file = forGoogleBackup(STORED);
  assert.doesNotMatch(text(file), new RegExp(KEY, "i"));
  for (const name of [
    "harbor.profiles.v1",
    "harbor.nuvio.kid.2",
    "harbor.watchlist.v1.alex",
    "harbor.localcw.v1.alex",
    "harbor.customlists.v1.alex",
  ])
    assert.deepEqual(JSON.parse(file[name]), JSON.parse(STORED[name]), name);
  assert.equal(JSON.parse(file["harbor.settings"]).uiLanguage, "de");
  assert.deepEqual(
    JSON.parse(file["harbor.installed-addons.alex"]).map((one: any) => one.transportUrl),
    [PLAIN],
  );
  // Another device must not take this one's name, or what it agreed on with the others.
  for (const name of ["harbor.tvlink.id", "harbor.tvlink.sync.v1.alex", ...Object.keys(WITH_KEYS)])
    assert.ok(!(name in file), name);
});

test("a restored app starts with it, signed out, and tells nothing as taken off", async () => {
  const wrote: Record<string, string> = {};
  const file = text(forGoogleBackup(STORED));
  (globalThis as any).__TAURI_INTERNALS__ = (window as any).__TAURI_INTERNALS__ = {
    invoke: async (name: string, given?: { content?: string }) => {
      if (given?.content !== undefined) wrote[name] = given.content;
      return name === "google_backup_read" ? file : null;
    },
  };
  await loadSecrets();
  await loadDurableStore();
  assert.deepEqual(getAllSecrets(), {});
  assert.equal(
    localStorage.getItem("harbor.watchlist.v1.alex"),
    STORED["harbor.watchlist.v1.alex"],
  );
  assert.equal(localStorage.getItem("harbor.nuvio.kid.2"), STORED["harbor.nuvio.kid.2"]);
  const settings = loadStoredSettings();
  assert.equal(settings.uiLanguage, "de");
  assert.ok(!settings.tmdbKey);
  assert.ok(!localStorage.getItem("harbor.settings")!.includes("_leftOut"));
  assert.ok(restoredAt() > 0);
  assert.ok(JSON.parse(wrote.user_data_write)["harbor.watchlist.v1.alex"]);
});

test("only settings Pier knows go in, a number or a switch too", () => {
  const settings = { uiLanguage: "de", newPin: 4711, newSwitch: true, _leftOut: ["tmdbKey"] };
  for (const key of ["harbor.settings", "harbor.settings.shared", "harbor.settings.alex"]) {
    const out = JSON.parse(forGoogleBackup({ [key]: text(settings) })[key]);
    assert.deepEqual(out, { uiLanguage: "de" }, key);
  }
});

test("an add-on's own words and somebody's own server stay out", () => {
  const pick = (one: object) =>
    JSON.parse(forGoogleBackup({ "harbor.installed-addons.alex": text([one]) })[
      "harbor.installed-addons.alex"
    ] ?? "[]");
  for (const id of [`https://one.example/${KEY}`, KEY, 7, undefined])
    assert.deepEqual(pick({ ...addon(PLAIN), id, installedAt: `x${KEY}` }), [
      { id: "addon.example", transportUrl: PLAIN, installedAt: 0 },
    ]);
  assert.equal(pick({ ...addon(PLAIN), id: "org.example.films" })[0].id, "org.example.films");
  for (const host of [
    "192.168.1.9",
    "203.0.113.7",
    "ann.duckdns.org",
    "ann.ddns.net",
    "ann.hopto.org",
    "tv.ann.synology.me",
    "box.tail1.ts.net",
    "nas.local",
    "nas",
  ])
    assert.deepEqual(pick(addon(`https://${host}/manifest.json`)), [], host);
});
