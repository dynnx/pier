import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import test, { mock } from "node:test";
import { fileURLToPath } from "node:url";
import "./_localstorage-stub.ts";
import { PROFILES_KEY } from "../src/lib/settings/profile-store.ts";

// BUG 457: one add-on a second device couldn't reach went to the end of the list everywhere.
// BUG 458: an Audiobookshelf that couldn't be reached at the first sync never arrived.
const reachable = new Set<string>();
let asked: string[] = [];
let slow: Promise<void> | null = null;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  asked.push(url.href);
  await slow;
  if (!reachable.has(url.hostname)) throw new TypeError("no route");
  if (url.pathname.endsWith("/login")) return Response.json({ user: { id: "u", token: "abs" } });
  const id = url.hostname.split(".")[0];
  return Response.json({ id, name: id, version: "1.0.0", resources: [], types: [] });
}) as typeof fetch;

// The next try in ten minutes must not keep the test open.
const later = globalThis.setTimeout;
globalThis.setTimeout = ((fn: () => void, ms?: number) => {
  const timer = later(fn, ms);
  return (ms ?? 0) > 100_000 ? timer.unref() : timer;
}) as typeof setTimeout;

// The real placers, cut out of the hook they live in.
const hook = readFileSync(
  new URL("../src/views/big-picture/phone/use-link-sync.ts", import.meta.url),
  "utf8",
);
const cut = (from: string, to: string) => {
  const start = hook.indexOf(from);
  const end = hook.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} is no longer there`);
  return hook.slice(start, end);
};
const made = fileURLToPath(new URL("./_link-late-placing.tmp.ts", import.meta.url));
const imports = hook
  .match(/import \{[^}]*\} from "[^"]+";/g)!
  .filter((line) =>
    /addon-store"|installed-order"|active-profile-id"|vault-lines"|in-turn"|own-servers\//.test(
      line,
    ),
  );
writeFileSync(
  made,
  [
    "// @ts-nocheck",
    ...imports,
    // Only servers of other kinds are kept in these two.
    "const listMangaSources = () => [], listEBookSources = () => [];",
    ...hook.match(/const \w+_MS = [^;]*;/g)!,
    cut("const BUILT_IN_ADDONS", "/** Keeps the choices made here"),
    cut("/** Builds the server another", "function createServerPlacer"),
    "export " + cut("function createServerPlacer", "/**\n * Installs, removes"),
    "export " + cut("function createAddonPlacer", "/** One book for each profile"),
  ].join("\n"),
);
const { createAddonPlacer, createServerPlacer } = await import(
  "./_link-late-placing.tmp.ts" as string
).finally(() => rmSync(made));
const { emptyBook, look, merge, readBook } = await import("../src/lib/tv-link/sync.ts");
const { addonKey, vaultLines } = await import("../src/lib/tv-link/vault-lines.ts");
const { serverKey } = await import("../src/lib/own-servers/link.ts");
const { sharedOwnServers } = await import("../src/lib/own-servers/store.ts");
const { inInstalledOrder } = await import("../src/lib/addons-store/installed-order.ts");
const { loadInstalled, setAddonEnabled } = await import("../src/lib/addon-store.ts");

const T = 1_800_000_000_000;
const none = { get: () => null, set: () => {} };
const url = (id: string) => `https://${id}.example/manifest.json`;
const key = (id: string) => addonKey(url(id));
const row = (id: string, n: number, more = {}) => ({ url: url(id), n, ...more });
const three = {
  [key("x")]: { at: 10, v: row("x", 0) },
  [key("y")]: { at: 10, v: row("y", 1) },
  [key("z")]: { at: 10, v: row("z", 2) },
};
const here = () => inInstalledOrder(loadInstalled()).map((a: { id: string }) => a.id);

/** A device with the real placers. `restart` keeps what is on disk only. */
function device() {
  let book = emptyBook();
  let lines: any[];
  let pin: string | null = null;
  let pinBusy = false;
  const start = () => {
    const placer = createAddonPlacer({ pid: () => "me" }, () => {});
    const servers = createServerPlacer(() => {});
    lines = vaultLines({
      ready: () => true,
      settings: () => ({}) as never,
      update: () => {},
      playlists: () => [],
      playlistKeys: () => new Map(),
      addPlaylist: () => {},
      removePlaylist: () => {},
      addons: placer.read,
      placeAddons: placer.place,
      addonMissing: placer.missing,
      sessions: { trakt: none, simkl: none, anilist: none, mal: none, stremio: none },
      pin: () => pin,
      pinBusy: () => pinBusy,
      setPin: (next: string | null) => {
        pinBusy = true;
        setTimeout(() => ((pin = next), (pinBusy = false)), 5);
      },
      servers: () => (servers.busy?.() ? null : sharedOwnServers()),
      serversAway: () => false,
      placeServers: servers.place ?? servers,
      serverUnplaced: servers.unplaced,
    } as never);
  };
  start();
  return {
    look: (now: number) => look(book, lines, now),
    take: (items: Record<string, { at: number; v: any }>, now: number) => {
      look(book, lines, now);
      return merge(book, lines, structuredClone(items), now);
    },
    at: (name: string) => book.items[name]?.at,
    v: (name: string) => book.items[name]?.v as any,
    text: () => JSON.stringify(book),
    restart: () => {
      book = readBook(JSON.stringify(book));
      start();
    },
  };
}
const settle = async () => {
  for (let i = 0; i < 80; i += 1) await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 15));
};

test.beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ activeId: "me", profiles: [{ id: "me", name: "Me", isPrimary: true }] }),
  );
  reachable.clear();
  asked = [];
  slow = null;
});
test.afterEach(() => mock.timers.reset());

test("one add-on that can't be reached moves nothing on the other devices", async () => {
  const laptop = device();
  reachable.add("y.example").add("z.example");
  laptop.take(three, T);
  laptop.look(T + 1);
  await settle();
  assert.deepEqual(here(), ["y", "z"]);
  laptop.look(T + 1000);
  laptop.restart();
  laptop.look(T + 2000);
  await settle();
  laptop.look(T + 3000);
  for (const id of ["x", "y", "z"]) assert.equal(laptop.at(key(id)), 10, id);
  assert.deepEqual(laptop.v(key("y")), row("y", 1));

  // Home again: it is there after all, in its own place, and still nothing is new.
  reachable.add("x.example");
  laptop.restart();
  laptop.look(T + 4000);
  await settle();
  laptop.look(T + 5000);
  assert.deepEqual(here(), ["x", "y", "z"]);
  for (const id of ["x", "y", "z"]) assert.equal(laptop.at(key(id)), 10, id);
});

test("a choice made here still goes while one is missing, with the place the others know", async () => {
  const laptop = device();
  reachable.add("y.example").add("z.example");
  laptop.take(three, T);
  await settle();
  laptop.look(T + 1000);
  setAddonEnabled(url("z"), false);
  laptop.look(T + 2000);
  assert.deepEqual(laptop.v(key("z")), row("z", 2, { off: true }));
  assert.equal(laptop.at(key("z")), T + 2000);
  assert.equal(laptop.at(key("y")), 10);
});

test("switched off elsewhere: it isn't told back as a choice made here", async () => {
  const laptop = device();
  for (const id of ["x", "y", "z"]) reachable.add(`${id}.example`);
  laptop.take(three, T);
  await settle();
  laptop.look(T + 1000);
  laptop.take({ [key("y")]: { at: 20, v: row("y", 1, { off: true }) } }, T + 2000);
  await settle();
  laptop.look(T + 3000);
  assert.equal(laptop.at(key("y")), 20);
  laptop.take({ [key("x")]: { at: 30, v: null } }, T + 4000);
  await settle();
  laptop.look(T + 5000);
  assert.equal(laptop.at(key("x")), 30, "nor is a removal");
});

for (const away of [["a"], ["c", "a"]])
  test(`with ${away.join(" and ")} missing the others get their place among all`, async () => {
    const names = ["a", "b", "c", "d"];
    for (const id of names) reachable.add(`${id}.example`);
    for (const id of away) reachable.delete(`${id}.example`);
    const cloud: Record<string, { at: number; v: any }> = Object.fromEntries(
      names.map((id, n) => [key(id), { at: 10, v: row(id, n) }]),
    );
    const lap = device();
    lap.take(cloud, T);
    await settle();
    lap.look(T + 1000);
    // Switched off elsewhere while another is missing here, or the missing ones come one by one.
    if (away.length === 1) {
      cloud[key("c")] = { at: T + 5000, v: row("c", 2, { off: true }) };
      lap.take(cloud, T + 6000);
      await settle();
      lap.look(T + 7000);
    }
    let now = T;
    for (const id of away) {
      now += 601_000;
      reachable.add(`${id}.example`);
      lap.restart();
      lap.take(cloud, now);
      await settle();
      lap.look(now + 1000);
    }
    assert.deepEqual(here(), names);
    for (const id of names) assert.equal(lap.at(key(id)), cloud[key(id)].at, `${id} told as new`);
  });

test("nothing is told while they are being placed", async () => {
  const laptop = device();
  for (const id of ["x", "y", "z"]) reachable.add(`${id}.example`);
  let go = () => {};
  slow = new Promise((r) => (go = r));
  laptop.take(three, T);
  laptop.look(T + 1000);
  go();
  await settle();
  laptop.look(T + 2000);
  assert.deepEqual(here(), ["x", "y", "z"]);
  for (const id of ["x", "y", "z"]) assert.equal(laptop.at(key(id)), 10, id);
});

test("one that is here under another spelling isn't placed over and over", async () => {
  const laptop = device();
  reachable.add("x.example");
  laptop.take({ [key("x")]: { at: 10, v: row("x", 0) } }, T);
  await settle();
  laptop.look(T + 1000);
  const other = "https://x.example/";
  laptop.take({ [addonKey(other)]: { at: 20, v: { url: other, n: 0 } } }, T + 2000);
  await settle();
  let heard = 0;
  const listen = () => (heard += 1);
  window.addEventListener("harbor:addons-changed", listen);
  for (const at of [3000, 4000]) {
    laptop.look(T + at);
    await settle();
  }
  window.removeEventListener("harbor:addons-changed", listen);
  assert.equal(heard, 0);
  assert.equal(loadInstalled().length, 1);
});

test("a PIN from another device keeps its time", async () => {
  const laptop = device();
  laptop.look(T);
  laptop.take({ "key|pin": { at: 30, v: "2468" } }, T + 1000);
  laptop.look(T + 1001);
  await settle();
  laptop.look(T + 2000);
  assert.equal(laptop.at("key|pin"), 30);
  assert.ok(!laptop.text().includes("2468"));
});

const shelf = {
  kind: "audiobookshelf" as const,
  name: "Books",
  address: "http://books.example",
  username: "sam",
  password: "secret-word",
  key: "",
  usesKey: false,
};
const shelfKey = serverKey(shelf);
const given = { [shelfKey]: { at: 40, v: shelf } };
const signedIn = () => sharedOwnServers().map(({ shared }) => shared?.password);

test("an Audiobookshelf that couldn't be reached is tried again after ten minutes", async () => {
  let clock = T;
  mock.method(Date, "now", () => clock);
  const laptop = device();
  laptop.take(given, clock);
  await settle();
  const once = asked.length;
  assert.ok(once > 0);
  for (let i = 0; i < 3; i += 1) laptop.take(given, (clock += 60_000));
  await settle();
  assert.equal(asked.length, once, "not at every round");
  assert.ok(!laptop.text().includes("secret-word"));
  reachable.add("books.example");
  laptop.take(given, (clock += 600_000));
  await settle();
  assert.deepEqual(signedIn(), ["secret-word"]);
  laptop.look((clock += 1000));
  assert.equal(laptop.at(shelfKey), 40, "with the time it came with");
  mock.restoreAll();
});

test("also after a restart, and with a changed password", async () => {
  const laptop = device();
  laptop.take(given, T);
  await settle();
  laptop.look(T + 1000);
  laptop.restart();
  reachable.add("books.example");
  laptop.take(given, T + 2000);
  await settle();
  laptop.look(T + 3000);
  assert.deepEqual(signedIn(), ["secret-word"]);

  reachable.clear();
  const changed = { [shelfKey]: { at: 50, v: { ...shelf, password: "newer" } } };
  laptop.take(changed, T + 4000);
  await settle();
  laptop.look(T + 5000);
  assert.deepEqual(signedIn(), ["secret-word"]);
  assert.ok((laptop.at(shelfKey) ?? 0) <= 50, "the old one isn't told as new");
  laptop.restart();
  reachable.add("books.example");
  laptop.take(changed, T + 6000);
  await settle();
  laptop.look(T + 7000);
  assert.deepEqual(signedIn(), ["newer"]);
  assert.equal(laptop.at(shelfKey), 50);
});
