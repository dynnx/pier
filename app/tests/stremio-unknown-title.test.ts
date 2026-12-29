import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { LibraryItem } from "../src/lib/stremio";

// A pretend Stremio account whose answer for one title can be empty although it has it.
(globalThis as { location?: unknown }).location ??= { hostname: "localhost" };
const account = new Map<string, LibraryItem>();
let answer: "ok" | "down" | "empty" = "ok";
let index: "ok" | "down" | "null" = "ok";
let writes = 0;
globalThis.fetch = (async (url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  if (answer === "down") throw new TypeError("no connection");
  if (String(url).endsWith("datastoreMeta")) {
    if (index === "down") throw new TypeError("no connection");
    const ids = index === "null" ? null : [...account.values()].map((it) => [it._id, it._mtime]);
    return new Response(JSON.stringify({ result: ids }));
  }
  if (String(url).endsWith("datastoreGet")) {
    const found = answer === "empty" ? [] : body.ids.flatMap((id: string) => account.get(id) ?? []);
    return new Response(JSON.stringify({ result: found }));
  }
  assert.ok(String(url).endsWith("datastorePut"));
  writes += 1;
  for (const item of body.changes) account.set(item._id, item);
  return new Response(JSON.stringify({ result: { success: true } }));
}) as typeof fetch;
const { libraryGetOneStrict, saveStremioBookmark } = await import("../src/lib/stremio");
const { markMovieWatchedStremio } = await import("../src/lib/stremio-watched-sync");
const { flushWriteQueue } = await import("../src/lib/stremio-write-queue");

const film = (id: string) => ({ id, type: "movie", name: "Harbour Lights" }) as never;
const mark = (id: string) => markMovieWatchedStremio("key", film(id), id, true);
function start() {
  account.clear();
  answer = index = "ok";
  writes = 0;
}
const held = (id: string) =>
  account.set(id, {
    _id: id,
    type: "movie",
    name: "Its own name",
    removed: false,
    temp: false,
    _mtime: "2026-01-01T00:00:00.000Z",
    state: { timeOffset: 900, timesWatched: 0 },
  } as unknown as LibraryItem);

test("an account with nothing in it takes its first title at once", async () => {
  start();
  assert.equal(await libraryGetOneStrict("key", "tt1"), null);
  assert.equal(await mark("tt1"), true);
  await saveStremioBookmark("key", "tt2", { type: "movie", name: "Second" }, true);
  assert.deepEqual([...account.keys()], ["tt1", "tt2"]);
});

test("an empty answer for a title this device never saw is not written over", async () => {
  start();
  held("tt3");
  answer = "empty";
  assert.equal(await mark("tt3"), false);
  await flushWriteQueue();
  assert.equal(writes, 0);
  answer = "ok";
  await flushWriteQueue();
  assert.equal(account.get("tt3")!.name, "Its own name");
  assert.equal(account.get("tt3")!.state!.timeOffset, 900);
  assert.equal(account.get("tt3")!.state!.flaggedWatched, 1);
});

for (const kind of ["down", "null"] as const)
  test(`a list of titles that is ${kind} is not an empty one`, async () => {
    start();
    index = kind;
    assert.equal(await mark("tt4"), false);
    await flushWriteQueue();
    assert.equal(writes, 0);
    index = "ok";
    await flushWriteQueue();
    assert.equal(account.get("tt4")!.state!.flaggedWatched, 1);
  });
