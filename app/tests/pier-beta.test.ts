import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { withNews } from "../src/lib/cloud/document.ts";
import { settingsLine } from "../src/lib/cloud/settings-lines.ts";
import { loadRosterBook, saveRosterBook } from "../src/lib/cloud/roster-shelf.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import { emptyBook, look, merge, pick } from "../src/lib/tv-link/sync.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const json = (path: string) => JSON.parse(read(path));
const PIER = "io.github.dynnx.harborplus";
const BETA = `${PIER}.beta`;
const beta = json("src-tauri/tauri.windows-beta.conf.json");
const pier = json("src-tauri/tauri.windows-plus.conf.json");

/** What Tauri does with one --config after another. */
function patched(base: any, patch: any): any {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const out = { ...(base && typeof base === "object" && !Array.isArray(base) ? base : {}) };
  for (const [key, value] of Object.entries(patch))
    if (value === null) delete out[key];
    else out[key] = patched(out[key], value);
  return out;
}
const base = json("src-tauri/tauri.conf.json");
const built = [json("src-tauri/tauri.windows.conf.json"), pier, beta].reduce(patched, base);

test("Pier Beta is an app of its own: name, program, ID and icon", () => {
  assert.equal(built.productName, "Pier Beta");
  assert.equal(built.mainBinaryName, "PierBeta");
  assert.equal(built.identifier, BETA);
  assert.equal(built.version, pier.version);
  // Its window is the normal one with another name; a list in an overlay replaces the whole list.
  assert.deepEqual(built.app.windows, [{ ...base.app.windows[0], title: "Pier Beta" }]);
  const icons = [...built.bundle.icon, built.bundle.windows.nsis.installerIcon];
  assert.ok(icons.length > 3 && icons.every((path) => path.startsWith("icons/beta/")));
  for (const path of icons) {
    const at = (name: string) => readFileSync(new URL(`../src-tauri/${name}`, import.meta.url));
    assert.notDeepEqual(at(path), at(path.replace("beta/", "")));
  }
  assert.equal(built.bundle.windows.nsis.installMode, "currentUser");
});

test("links, file types and updates stay with the normal Pier", () => {
  assert.deepEqual(built.plugins["deep-link"].desktop.schemes, []);
  assert.deepEqual(built.bundle.fileAssociations, []);
  // An empty list, not a missing one: without the setting the updater stops the start.
  assert.deepEqual(built.plugins.updater.endpoints, []);
  assert.ok(built.plugins.updater.pubkey);
});

test("installing or removing Pier Beta gives nobody's links or file types away", () => {
  const hooks = read("src-tauri/installer/pier-hooks.nsh");
  const macro = (name: string) =>
    hooks.slice(
      hooks.indexOf(`!macro ${name}`),
      hooks.indexOf("!macroend", hooks.indexOf(`!macro ${name}`)),
    );
  // A link is only changed when it opens the program that is being installed or removed.
  const ours = '"$\\"$INSTDIR\\${MAINBINARYNAME}.exe$\\" $\\"%1$\\""';
  for (const name of ["PierReturnLink", "PierGiveBackStremio"]) {
    const text = macro(name);
    const check = text.indexOf(`$0 == ${ours}`);
    assert.ok(check > 0, name);
    assert.ok(check < text.search(/DeleteRegKey|WriteRegStr/), name);
  }
  // The file types are only looked at under the normal Pier's own ID.
  const types = macro("PierRestoreVideoTypes");
  assert.match(types, /!if "\$\{BUNDLEID\}" == "io\.github\.dynnx\.harborplus"\n/);
  // No start-up entry anywhere.
  assert.doesNotMatch(hooks + JSON.stringify(built.bundle), /CurrentVersion\\+Run|autostart/i);
});

test("the running Pier Beta never claims a link", () => {
  const lib = read("src-tauri/src/lib.rs");
  for (const call of ["claim_harbor_links(", "claim_stremio_links(", "release_stremio_links("]) {
    const before = lib.slice(0, lib.indexOf(call));
    const guard = before.lastIndexOf('cfg!(feature = "context-review")');
    assert.ok(before.length - guard < 500, call);
    assert.match(before.slice(guard, guard + 60), /beta::on\(\)/, call);
  }
});

test("only Pier Beta's own ID says it is the beta, before the page's first code", async () => {
  // No window with the mark here, as in every normal build and in a browser.
  const { IS_PIER_BETA, APP_NAME } = await import("../src/lib/pier-beta.ts");
  assert.equal(IS_PIER_BETA, false);
  assert.equal(APP_NAME, "Pier");
  assert.match(
    read("src-tauri/src/lib.rs"),
    /if beta::on\(\) \{\s*app_builder\.plugin\(beta::plugin\(\)\)/,
  );
  const rust = read("src-tauri/src/beta.rs");
  assert.ok(rust.includes(`ID: &str = "${built.identifier}"`));
  assert.equal(rust.split("ON.store(true").length, 2);
  assert.match(rust, /if !is\(identifier\) \{\s*return true;\s*\}\s*ON\.store\(true/);
  // An init script runs before anything on the page does.
  assert.match(rust, /\.js_init_script\(script\(copied\)\)/);
  assert.notEqual(patched(base, pier).identifier, BETA);
});

test("one switch builds it, and never as a public release", () => {
  const build = read("scripts/windows-build.ps1");
  assert.match(build, /\[switch\]\$Beta/);
  assert.match(build, /\$Check, \$Public, \$Beta \| Where-Object \{ \$_ \}\)\.Count -gt 1/);
  const order = ["windows-plus.conf.json')", "windows-beta.conf.json')", 'pier-build.json")'].map(
    (name) => build.indexOf(name, build.indexOf("$configs = ")),
  );
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2], String(order));
  assert.match(build, /\$Beta\) \{ \$binary = 'PierBeta' \}/);
  assert.match(build, /Pier-Beta-Setup\.exe/);
  assert.match(build, /\$Beta\) \{ \$kind = 'beta' \}/);
});

const passed = `(${read("src-tauri/src/beta-first-start.js")})`;
function firstStart(store: Storage) {
  vm.runInNewContext(`${passed}(store)`, { store });
}
const all = (store: Storage) =>
  Object.fromEntries(
    Array.from({ length: store.length }, (_, i) => store.key(i)!)
      .sort()
      .map((key) => [key, store.getItem(key)]),
  );

test("the copied storage keeps what is the user's and drops what is the other app's", async () => {
  localStorage.clear();
  const { NUVIO_STATE_KEY } = await import("../src/lib/active-profile-id.ts");
  const own = {
    "harbor.profiles.v1": '[{"id":"a"}]',
    "harbor.auth.a": '{"authKey":"k"}',
    "harbor.sync.v1": "book",
    "harbor.github.synced.v1": "1",
    "harbor.tvlink.once": "other",
    // Title pictures, reading sounds, stations, own channels, friends' notes and setup.
    ...Object.fromEntries(
      [
        "harbor.title-art.v1.a",
        "harbor.title-art.imported.v1",
        "harbor.titles.popout",
        "harbor.reading.sounds.v1",
        "harbor.ebook.changes.v1",
        "harbor.radio.favorites.v1.a",
        "harbor.radio.recents.v1.a",
        "harbor.radio.count.v1",
        "harbor.radio-servers.v1",
        "harbor.own-channels.v1",
        "harbor.friendnotes.v1.a",
        "harbor.opening.v1",
        "harbor.setup.before.v1.a",
        "harbor.scene-gaps.v1",
        "harbor.sports.video-sync.v1",
        "harbor.anime-source.v1",
        "harbor.addons.recommended.hidden.v1",
        "harbor.addons.recommended.used.v1",
        "pier.words.nuvio-account",
      ].map((key) => [key, `kept ${key}`]),
    ),
  };
  for (const [key, value] of Object.entries(own)) localStorage.setItem(key, value);
  for (const key of [
    "harbor.tvlink.id",
    "harbor.tvlink.port",
    "harbor.tvlink.on",
    "harbor.tvlink.devices.v1",
    "harbor.tvlink.storage.v1",
    "harbor.theme-session",
    "harbor.theme-session.a",
    "harbor.nuvio.sync_client_id",
    "harbor.together.clientId",
    "harbor.listen-together.clientId",
    "harbor.theme-client-id",
    "harbor.auto-download.v1",
    "harbor.auto-download.v1.schedule",
    "harbor.trakt.session.v1.a",
    "harbor.mal.session.v1",
  ])
    localStorage.setItem(key, "x");
  saveRosterBook({ ...loadRosterBook(), me: "device-1", gone: ["b"] });
  localStorage.setItem(
    NUVIO_STATE_KEY,
    JSON.stringify({ session: { access_token: "t" }, profiles: [1], activeProfileIndex: 2 }),
  );
  const folder = `C:\\Users\\a\\AppData\\Roaming\\${PIER}\\fonts`;
  localStorage.setItem(
    "harbor.settings.a",
    JSON.stringify({
      traktAccessToken: "t",
      traktRefreshToken: "r",
      streamCacheDir: "D:\\c",
      folder,
      theme: "x",
    }),
  );
  localStorage.setItem("harbor.plain", `${folder}|${encodeURIComponent(folder)}|${PIER}`);
  localStorage.setItem(
    "harbor.downloads.v1",
    JSON.stringify([{ id: "1", status: "done", path: "D:\\a.mkv" }]),
  );

  firstStart(localStorage);
  const now = all(localStorage);
  const ours = folder.replace(PIER, BETA);
  for (const [key, value] of Object.entries(own)) assert.equal(now[key], value, key);
  assert.equal(loadRosterBook().me, "");
  assert.deepEqual(loadRosterBook().gone, ["b"]);
  assert.deepEqual(JSON.parse(now[NUVIO_STATE_KEY]!), {
    session: null,
    profiles: [1],
    activeProfileIndex: 2,
  });
  assert.deepEqual(JSON.parse(now["harbor.settings.a"]!), { folder: ours, theme: "x" });
  assert.equal(now["harbor.plain"], `${ours}|${encodeURIComponent(ours)}|${PIER}`);
  // A film deleted in one app would be gone from the other.
  assert.equal(now["harbor.downloads.v1"], undefined);
  assert.equal(Object.values(now).filter((value) => value === "x").length, 0);

  // The user's later choices are not looked at again.
  localStorage.setItem("harbor.tvlink.id", "mine");
  firstStart(localStorage);
  assert.equal(localStorage.getItem("harbor.tvlink.id"), "mine");
});

test("a stop halfway through the storage is made up for at the next start", () => {
  localStorage.clear();
  localStorage.setItem("harbor.tvlink.id", "x");
  localStorage.setItem("harbor.zz", `/${PIER}/a`);
  const stops = {
    get length() {
      return localStorage.length;
    },
    key: (at: number) => localStorage.key(at),
    getItem: (key: string) => localStorage.getItem(key),
    setItem: () => {},
    removeItem: () => {
      throw new Error("closed");
    },
  } as unknown as Storage;
  assert.throws(() => firstStart(stops));
  firstStart(localStorage);
  assert.equal(localStorage.getItem("harbor.tvlink.id"), null);
  assert.equal(localStorage.getItem("harbor.zz"), `/${BETA}/a`);
});

test("an older Pier keeps and hands on what only the beta knows", () => {
  let settings = { ...DEFAULT };
  const line = settingsLine(
    () => settings,
    (patch) => {
      settings = { ...settings, ...patch };
    },
  );
  const items = {
    [`${line.key}newInTheBeta`]: { at: 50, v: { any: ["thing"] } },
    "beta-line|1": { at: 50, v: "new" },
  };
  const book = emptyBook();
  merge(book, [line], items, 100);
  look(book, [line], 200);
  assert.deepEqual(settings, DEFAULT);
  settings = { ...settings, subFontSize: DEFAULT.subFontSize + 1 };
  look(book, [line], 300);
  const news = pick(book, [line], {}, () => true).items;
  for (const [key, item] of Object.entries(items)) assert.deepEqual(news[key], item);
  const file = withNews({ rest: { later: 1 }, items }, news, 300)!;
  assert.equal(file.rest.later, 1);
  assert.deepEqual({ ...file.items, ...items }, file.items);
  assert.ok(Object.keys(file.items).length > Object.keys(items).length);
});
