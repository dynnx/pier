import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// BUG 415: what was added or taken off while Nuvio couldn't be reached was never sent on its own.
const events = new EventTarget();
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client");
const library = await import("../src/lib/nuvio/nuvio-library");
const { startNuvioMutationRetry } = await import("../src/lib/nuvio/nuvio-sync");
Object.assign(globalThis, {
  window: events,
  document: Object.assign(new EventTarget(), { visibilityState: "visible" }),
});

type Row = { content_id: string; content_type: string; name: string; added_at?: number };
/** Nuvio, with what every device sees. */
let server: Map<string, Row>;
let online: boolean;
let mayList: boolean;
let calls: string[];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const what = url.split("/").at(-1)!;
  calls.push(what);
  if (!online) throw new TypeError("fetch failed");
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (what === "sync_pull_library") {
    if (!mayList) return Response.json({}, { status: 503 });
    return Response.json([...server.values()].slice(body.p_offset, body.p_offset + body.p_limit));
  }
  if (what === "sync_delete_library_items")
    for (const key of body.p_keys) server.delete(key.content_id);
  if (what === "sync_push_library_items")
    for (const item of body.p_items) server.set(item.content_id, item);
  return Response.json(what === "sync_get_library_delta_cursor" ? 1 : []);
}) as typeof fetch;

const film = (id: string, added_at?: number): Row => ({
  content_id: id,
  content_type: "movie",
  name: id,
  added_at,
});
const HOUR = 3_600_000;
let stop = () => {};

test.beforeEach((t) => {
  localStorage.clear();
  server = new Map([["old", film("old", 1000)]]);
  [online, mayList, calls] = [false, true, []];
  (t as test.TestContext).mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1.79e12 });
  localStorage.setItem("harbor.account-provider", "nuvio");
  saveNuvioState({
    session: {
      access_token: "a",
      refresh_token: "r",
      expires_at: 9e12,
      token_type: "bearer",
      user: { id: "user-1" },
    },
    profiles: [],
    activeProfileIndex: 1,
    lastSyncedAt: null,
  });
  library.writeCachedNuvioLibrary(1, [film("old", 1000) as never]);
});
test.afterEach(() => stop());

const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((done) => setImmediate(done));
};
async function pass(t: test.TestContext, ms: number, step = 1000) {
  for (let at = 0; at < ms; at += step) {
    t.mock.timers.tick(step);
    await settle();
  }
}
const start = () => (stop = startNuvioMutationRetry());
const here = () =>
  library
    .readCachedNuvioLibrary(1)
    .map((i) => i.content_id)
    .sort();
const there = () => [...server.keys()].sort();

test("changes made without a connection go out when it is back", async (t) => {
  start();
  library.addNuvioLibraryItem(1, film("new", Date.now()) as never);
  library.removeNuvioLibraryItem(1, "old", "movie");
  await pass(t, 5000);
  assert.deepEqual(there(), ["old"]);
  t.mock.timers.tick(HOUR);
  online = true;
  events.dispatchEvent(new Event("online"));
  await pass(t, 3000);
  assert.deepEqual(there(), ["new"]);
  assert.deepEqual(here(), ["new"]);
  assert.equal(library.hasPendingLibraryChanges(1), false);
  calls = [];
  await pass(t, 120_000, 10_000);
  assert.deepEqual(calls, [], "nothing left to do, so nothing is asked");
});

test("and at the next start, or by itself when only Nuvio was away", async (t) => {
  library.addNuvioLibraryItem(1, film("new", Date.now()) as never);
  await pass(t, 1000);
  start();
  await pass(t, 3000);
  assert.deepEqual(there(), ["old"]);
  online = true;
  await pass(t, 70_000, 5000);
  assert.deepEqual(there(), ["new", "old"]);
});

test("the tries get further apart", async (t) => {
  start();
  library.addNuvioLibraryItem(1, film("new", Date.now()) as never);
  await pass(t, 10 * 60_000, 1000);
  const tries = calls.filter((name) => name === "sync_push_library_items").length;
  assert.ok(tries > 5 && tries < 20, String(tries));
});

test("a removal that waited doesn't take away what was added again later elsewhere", async (t) => {
  start();
  library.removeNuvioLibraryItem(1, "old", "movie");
  assert.deepEqual(here(), []);
  await pass(t, 2000);
  t.mock.timers.tick(HOUR);
  server.set("old", film("old", Date.now()));
  t.mock.timers.tick(HOUR);
  online = true;
  events.dispatchEvent(new Event("online"));
  await pass(t, 3000);
  assert.deepEqual(there(), ["old"]);
  assert.deepEqual(here(), ["old"], "and it is shown here again");
  assert.equal(library.hasPendingLibraryChanges(1), false);
});

test("while Nuvio can't show the library, a removal that waited keeps waiting", async (t) => {
  start();
  library.removeNuvioLibraryItem(1, "old", "movie");
  library.addNuvioLibraryItem(1, film("new", Date.now()) as never);
  await pass(t, 2000);
  t.mock.timers.tick(HOUR);
  [online, mayList] = [true, false];
  events.dispatchEvent(new Event("online"));
  await pass(t, 3000);
  assert.deepEqual(there(), ["new", "old"], "an added title doesn't have to wait for it");
  assert.deepEqual(here(), ["new"]);
  mayList = true;
  await pass(t, 70_000, 5000);
  assert.deepEqual(there(), ["new"]);
});

test("a removal from before this version, or a title without a date, goes as before", async (t) => {
  server.set("dateless", film("dateless"));
  library.writePendingDeletes(1, [{ content_id: "old", content_type: "movie" }]);
  start();
  library.removeNuvioLibraryItem(1, "dateless", "movie");
  await pass(t, 2000);
  t.mock.timers.tick(HOUR);
  online = true;
  events.dispatchEvent(new Event("online"));
  await pass(t, 3000);
  assert.deepEqual(there(), []);
});
