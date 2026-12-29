// The channel lists when the storage of the page is gone or looks empty at a start.
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { spawnSync } from "node:child_process";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";

const KEY = "harbor.iptv.playlists.v1";
const LOGINS = "harbor.iptv.credentials.v1";
const COPY = "pier.iptv.playlists.copy.v1";
type State = { storage: Record<string, string>; secrets: Record<string, string> | null };
type After = State & { lists: { name: string; url: string }[] };

/** One start of the app: `act` runs once the secrets are read. `secrets` null: no secrets file (a browser). */
function start(state: State, act = "", early = "", closed = false): After {
  const code = `
    await import("./tests/_localstorage-stub.ts");
    const state = ${JSON.stringify(state)};
    for (const [k, v] of Object.entries(state.storage)) localStorage.setItem(k, v);
    let secrets = state.secrets && JSON.stringify(state.secrets);
    if (secrets !== null) globalThis.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      if (cmd === "secrets_read") { if (${closed}) throw new Error("locked"); return secrets; }
      if (cmd === "secrets_write") { secrets = args.content; return null; }
      throw new Error("unexpected command " + cmd);
    } };
    const lists = await import("./src/lib/iptv/playlists-store.ts");
    const store = await import("./src/lib/secret-store.ts");
    const later = async () => { for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 0)); await store.flushSecrets(); } };
    ${early}
    await store.loadSecrets();
    await later();
    ${act}
    await later();
    const storage = {};
    for (let i = 0; i < localStorage.length; i++) storage[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
    const shown = lists.readPlaylists();
    await later();
    console.log("RESULT" + JSON.stringify({ storage, secrets: secrets && JSON.parse(secrets), lists: shown }));
  `;
  const run = spawnSync(
    // @ts-expect-error Node only.
    process.execPath,
    [
      "--import",
      "./scripts/node-test-environment.mjs",
      "--experimental-loader",
      "./scripts/node-test-loader.mjs",
      "--input-type=module",
      "-e",
      code,
    ],
    { cwd: new URL("..", import.meta.url), encoding: "utf8" },
  );
  const line = run.stdout.split("\n").find((one: string) => one.startsWith("RESULT"));
  assert.ok(line, run.stderr);
  return JSON.parse(line.slice(6)) as After;
}

const M3U = { id: "a", name: "Plain", url: "http://tv.example/a.m3u", kind: "m3u" };
const XTREAM = {
  id: "x",
  name: "With a login",
  url: "http://tv.example/get.php?username=me&password=hidden-word&type=m3u_plus&output=ts",
  epgUrl: "http://tv.example/xmltv.php?username=me&password=hidden-word",
  kind: "xtream",
  xtream: { server: "http://tv.example", username: "me", password: "hidden-word" },
};
const used = (): After => start({ storage: { [KEY]: JSON.stringify([M3U, XTREAM]) }, secrets: {} });
const names = (after: After) => after.lists.map(({ name }) => name);

test("an empty storage is never answered with an empty list", () => {
  const after = start({ storage: {}, secrets: {} });
  assert.equal(after.storage[KEY], undefined);
  assert.equal(after.secrets?.[COPY], undefined);
  // The version before this one kept only the logins.
  const older = start({
    storage: {},
    secrets: { [LOGINS]: '{"x":{"username":"me","password":"p"}}' },
  });
  assert.equal(older.storage[KEY], undefined);
  assert.equal(older.secrets?.[LOGINS], '{"x":{"username":"me","password":"p"}}');
});

test("the same in a browser, and with a list that can't be read", () => {
  assert.equal(start({ storage: {}, secrets: null }).storage[KEY], undefined);
  assert.equal(start({ storage: { [KEY]: "[{ cut" }, secrets: {} }).storage[KEY], "[{ cut");
});

test("the lists come back from the copy beside the logins, with their passwords", () => {
  const before = used();
  assert.doesNotMatch(before.storage[KEY], /hidden-word/);
  assert.match(before.secrets?.[COPY] ?? "", /hidden-word/);
  for (const storage of [{}, { [KEY]: "[{ cut" }] as Record<string, string>[]) {
    const after = start({ storage, secrets: before.secrets });
    assert.deepEqual(after.lists, before.lists);
    assert.equal(after.storage[KEY], before.storage[KEY]);
    assert.equal(after.lists[1].url, XTREAM.url);
  }
});

test("lists taken off by hand stay off", () => {
  const before = used();
  const one = start(
    before,
    `lists.writePlaylists(lists.readPlaylists().filter((l) => l.id !== "a"));`,
  );
  assert.deepEqual(names(start({ storage: {}, secrets: one.secrets })), ["With a login"]);
  const none = start(before, `lists.writePlaylists([]);`);
  assert.equal(none.storage[KEY], "[]");
  assert.deepEqual(names(start({ storage: {}, secrets: none.secrets })), []);
  // Closed before the copy was written: the list itself counts.
  assert.deepEqual(names(start({ storage: none.storage, secrets: before.secrets })), []);
});

test("a list added after the storage was lost joins the old ones", () => {
  const added = `lists.writePlaylists([...lists.readPlaylists(), { id: "n", name: "New", url: "http://n.example/n.m3u" }]);`;
  assert.deepEqual(names(start({ storage: {}, secrets: used().secrets }, added)), [
    "Plain",
    "With a login",
    "New",
  ]);
  // Also in the moment before the secrets are read.
  assert.deepEqual(names(start({ storage: {}, secrets: used().secrets }, "", added)).sort(), [
    "New",
    "Plain",
    "With a login",
  ]);
});

test("a list added while secrets.json can't be read doesn't replace the others", () => {
  const added = `lists.writePlaylists([...lists.readPlaylists(), { id: "n", name: "New", url: "http://n.example/n.m3u" }]);`;
  for (const early of [false, true]) {
    const between = start(
      { storage: {}, secrets: used().secrets },
      early ? "" : added,
      early ? added : "",
      true,
    );
    assert.deepEqual(names(between), ["New"]);
    const after = start(between);
    assert.deepEqual(names(after).sort(), ["New", "Plain", "With a login"]);
    // Once only: what is taken off then stays off.
    const less = start(after, `lists.writePlaylists([]);`);
    assert.deepEqual(names(start(less)), []);
  }
});

test("a damaged entry takes neither the start nor the other lists with it", () => {
  const damaged = [
    null,
    {},
    { id: "b", url: null },
    { id: "c", url: 5 },
    { ...XTREAM, xtream: {} },
  ];
  for (const one of damaged) {
    const after = start({ storage: { [KEY]: JSON.stringify([one, M3U]) }, secrets: {} });
    assert.ok(names(after).includes("Plain"), JSON.stringify(one));
  }
  const back = start({
    storage: {},
    secrets: {
      [COPY]: JSON.stringify([null, M3U, { name: "Without an id", url: "http://i.example" }]),
    },
  });
  assert.deepEqual(names(back), ["Plain", "Without an id"]);
});

test("a storage that comes back while secrets.json can't be read keeps what is taken off then", () => {
  const before = used();
  const list = JSON.stringify(before.storage[KEY]);
  const act = `lists.readPlaylists(); localStorage.setItem("${KEY}", ${list});
    lists.writePlaylists(lists.readPlaylists().filter((l) => l.id !== "a"));`;
  const between = start({ storage: {}, secrets: before.secrets }, act, "", true);
  assert.equal(names(start(between)).includes("Plain"), false);
});

test("typed in again meanwhile, a list isn't there twice", () => {
  const again = `lists.writePlaylists([{ ...${JSON.stringify(M3U)}, id: "again" }]);`;
  const between = start({ storage: {}, secrets: used().secrets }, again, "", true);
  assert.deepEqual(names(start(between)), ["Plain", "With a login"]);
});

const add = (...more: object[]) =>
  `lists.writePlaylists([...lists.readPlaylists(), ...${JSON.stringify(more)}]);`;
const GUIDE = { id: "g", name: "Guide", url: "", kind: "epg", epgUrl: "http://g.example/1.xml" };
const LOGIN = {
  id: "y",
  name: "Second login",
  url: "http://two.example/get.php?username=you&password=other-word&type=m3u_plus&output=ts",
  epgUrl: "http://two.example/xmltv.php?username=you&password=other-word",
  kind: "xtream",
  xtream: { server: "http://two.example", username: "you", password: "other-word" },
};

test("guides and lists with a login have no address of their own and are still told apart", () => {
  const before = start({ storage: { [KEY]: JSON.stringify([M3U, GUIDE, XTREAM]) }, secrets: {} });
  const other = { ...GUIDE, id: "h", name: "Other guide", epgUrl: "http://g.example/2.xml" };
  const between = start({ storage: {}, secrets: before.secrets }, add(other, LOGIN), "", true);
  const after = start(between);
  assert.deepEqual(names(after), ["Plain", "Guide", "With a login", "Other guide", "Second login"]);
  assert.equal(after.lists.at(-1)?.url, LOGIN.url);
});

test("a login added while secrets.json can't be read joins the saved ones", () => {
  const before = used();
  const between = start(before, add(LOGIN), "", true);
  const after = start(between);
  assert.deepEqual(
    after.lists.map(({ url }) => url),
    [M3U.url, XTREAM.url, LOGIN.url],
  );
  assert.equal(after.storage[LOGINS], undefined);
  assert.doesNotMatch(after.storage[KEY], /other-word/);
});

test("one address twice, but with a name, guide or player name of its own, stays twice", () => {
  const more = [
    { ...M3U, id: "1", name: "For the kids" },
    { ...M3U, id: "2", epgUrl: "http://g.example/1.xml" },
    { ...M3U, id: "3", userAgent: "VLC" },
  ];
  const between = start({ storage: {}, secrets: used().secrets }, add(...more), "", true);
  assert.equal(start(between).lists.length, 5);
});

test("typed in again meanwhile, a list with a login isn't there twice either", () => {
  const again = add({ ...XTREAM, id: "again" });
  const between = start({ storage: {}, secrets: used().secrets }, again, "", true);
  assert.deepEqual(names(start(between)), ["Plain", "With a login"]);
});

test("with a full storage the old lists stay in the copy", () => {
  const added = `lists.writePlaylists([{ id: "n", name: "New", url: "http://n.example/n.m3u" }]);`;
  const between = start({ storage: {}, secrets: used().secrets }, added, "", true);
  const full = `const set = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (k, v) => { if (k === "${KEY}") throw new DOMException("full", "QuotaExceededError"); set(k, v); };
    lists.readPlaylists();`;
  const after = start(start(between, "", full));
  assert.deepEqual(names(after).sort(), ["New", "Plain", "With a login"]);
});

test("a browser keeps no second copy, which would lie open there", () => {
  const after = start({ storage: { [KEY]: JSON.stringify([M3U]) }, secrets: null });
  assert.equal(after.storage[COPY], undefined);
  assert.deepEqual(names(after), ["Plain"]);
});

test("the copy never leaves this device in a backup", async () => {
  const { isPortable } = await import("../src/lib/backup.ts");
  assert.equal(isPortable(COPY), false);
  assert.equal(isPortable(LOGINS), true);
});
