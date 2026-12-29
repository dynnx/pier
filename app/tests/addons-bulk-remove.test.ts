import assert from "node:assert/strict";
import test from "node:test";

const events = Object.assign(new EventTarget(), { location: { hostname: "app.test" } });
(globalThis as { window?: unknown }).window = events;
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
};

const { installFromUrl, sendRemovals, uninstallAddon } = await import("../src/lib/addon-store");
const { writeStremioSession } = await import("../src/lib/stremio-session");
const { removeInTurn, stopRemoving } = await import("../src/lib/addons-store/bulk-remove");
const { withoutRemoved } = await import("../src/lib/addons-store/waiting");
const { stremioAccountId } = await import("../src/lib/auth");
const { emptyBook, look, merge } = await import("../src/lib/tv-link/sync");
const { extensionKey, extensionLine } = await import("../src/lib/tv-link/extension-lines");

const address = (id: string) => `https://${id}.example/manifest.json`;
const row = (id: string) => ({ transportUrl: address(id), manifest: { id, name: id } });
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const settle = () => new Promise((done) => setTimeout(done, 60));

function person(activeId = "me") {
  store.set(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId,
      profiles: [{ id: "me", isPrimary: true }, { id: "other" }],
    }),
  );
}

/** An account with five add-ons, and a Stremio that can be out of reach and that is slow. */
function pretendStremio(key: string) {
  store.clear();
  person();
  writeStremioSession("me", JSON.stringify({ authKey: key, user: { _id: "u" } }));
  const s = { rows: ["a", "b", "c", "d", "e"].map(row), away: false, asked: 0 };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/addonCollection")) s.asked++;
    await new Promise((done) => setTimeout(done, 2));
    if (url.endsWith("/addonCollectionGet"))
      return s.away ? answer({}, 503) : answer({ result: { addons: s.rows } });
    if (url.endsWith("/addonCollectionSet")) {
      if (s.away) return answer({}, 503);
      s.rows = JSON.parse(String(init?.body)).addons;
      return answer({ result: { success: true } });
    }
    const id = new URL(url).hostname.split(".")[0];
    return answer({ id, name: id, version: "1.0.0", resources: [], types: [] });
  }) as typeof fetch;
  return s;
}
const ids = (s: { rows: Array<{ manifest: { id: string } }> }) => s.rows.map((r) => r.manifest.id);
const takeOff = (...names: string[]) =>
  removeInTurn(
    names.map((id) => ({
      key: id,
      remove: () => uninstallAddon(id, address(id), { oneOfSeveral: true }),
    })),
    sendRemovals,
  );

test("several leave the Stremio account and no write puts an earlier one back", async () => {
  const s = pretendStremio("bulk-here");
  const result = await takeOff("a", "c", "e");
  assert.deepEqual(result, { removed: ["a", "c", "e"], failed: [], left: [] });
  assert.deepEqual(ids(s), ["b", "d"]);
  assert.equal(s.asked, 2, "one read and one write for all of them");
});

test("without internet they go here, and from the account as soon as it answers", async () => {
  const s = pretendStremio("bulk-away");
  s.away = true;
  await takeOff("a", "c");
  // Another device added one meanwhile, from the list as it was.
  s.rows = [...s.rows, row("f")];
  s.away = false;
  events.dispatchEvent(new Event("online"));
  await settle();
  await settle();
  assert.deepEqual(ids(s), ["b", "d", "e", "f"]);
  await installFromUrl(address("g"));
  assert.deepEqual(ids(s), ["b", "d", "e", "f", "g"], "a later change does not bring them back");
});

test("other devices are told of each removed extension, and an old list does not undo it", async () => {
  const one = (id: string) => ({ format: "aidoku", id, url: "https://list.example/index.json" });
  const device = () => {
    const state = { list: ["a", "b", "c"].map(one), told: [] as Record<string, unknown>[] };
    const line = extensionLine({
      read: () => state.list,
      place: (changes) => void state.told.push(changes),
    });
    return { state, line, book: emptyBook() };
  };
  const here = device();
  const there = device();
  look(here.book, [here.line], 1000);
  look(there.book, [there.line], 1000);
  const old = structuredClone(there.book.items);
  let at = 2000;
  await removeInTurn(
    ["a", "b"].map((id) => ({
      key: id,
      remove: async () => {
        here.state.list = here.state.list.filter((ext) => ext.id !== id);
        look(here.book, [here.line], at++);
      },
    })),
  );
  merge(there.book, [there.line], here.book.items, 3000);
  const told = Object.assign({}, ...there.state.told);
  assert.equal(told[extensionKey(one("a"))], null);
  assert.equal(told[extensionKey(one("b"))], null);
  assert.ok(!(extensionKey(one("c")) in told));
  merge(here.book, [here.line], old, 4000);
  assert.equal(here.book.items[extensionKey(one("a"))]!.v, null);
  assert.equal(here.book.items[extensionKey(one("b"))]!.v, null);
});

test("it stops when somebody else's profile opens, and only one run goes at a time", async () => {
  person();
  const did: string[] = [];
  const item = (key: string, then?: () => void) => ({
    key,
    remove: async () => {
      did.push(key);
      await settle();
      then?.();
    },
  });
  const run = removeInTurn([
    item("a"),
    item("b", () => {
      person("other");
      events.dispatchEvent(new Event("harbor:active-profile-changed"));
      events.dispatchEvent(new Event("harbor:profiles-changed"));
    }),
    item("c"),
  ]);
  assert.equal(await removeInTurn([item("x")]), null);
  assert.deepEqual(await run, { removed: ["a", "b"], failed: [], left: ["c"] });
  assert.deepEqual(did, ["a", "b"]);
});

test("what the account could not be told of yet is held, and not shown as still there", async () => {
  const s = pretendStremio("bulk-held");
  s.away = true;
  const result = await takeOff("a", "b");
  assert.deepEqual(result?.removed, ["a", "b"]);
  assert.deepEqual(
    withoutRemoved("me", stremioAccountId("bulk-held"), s.rows).map((r) => r.manifest.id),
    ["c", "d", "e"],
  );
});

test("closed halfway, what went stays gone and the account hears of it", async () => {
  const s = pretendStremio("bulk-closed");
  await uninstallAddon("a", address("a"), { oneOfSeveral: true });
  assert.equal(s.asked, 0);
  events.dispatchEvent(new Event("online"));
  await settle();
  assert.deepEqual(ids(s), ["b", "c", "d", "e"]);
});

test("the account of who asked is told, also when somebody else is here by then", async () => {
  const s = pretendStremio("bulk-other");
  const run = takeOff("a", "b");
  person("other");
  events.dispatchEvent(new Event("harbor:active-profile-changed"));
  assert.deepEqual(await run, { removed: ["a"], failed: [], left: ["b"] });
  await settle();
  assert.deepEqual(ids(s), ["b", "c", "d", "e"]);
});

test("three hundred in one go still let the page draw and be stopped", async () => {
  person();
  let drew = 0;
  const ticking = setInterval(() => drew++, 1);
  const busy = () => {
    const end = performance.now() + 2;
    while (performance.now() < end);
  };
  const result = await removeInTurn(
    Array.from({ length: 300 }, (_, n) => ({
      key: `${n}`,
      remove: async () => {
        busy();
        if (drew === 3) stopRemoving();
      },
    })),
  );
  clearInterval(ticking);
  assert.ok(drew >= 3);
  assert.ok(result!.left.length > 0);
});

test("a list that can't be read afterwards does not lose what was removed", async () => {
  person();
  const warn = console.warn;
  console.warn = () => {};
  const result = await removeInTurn([{ key: "a", remove: async () => {} }], async () => {
    throw new Error("no");
  });
  console.warn = warn;
  assert.deepEqual(result, { removed: ["a"], failed: [], left: [] });
});
