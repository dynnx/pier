import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { Meta } from "../src/lib/cinemeta";
import type { LibraryItem } from "../src/lib/stremio";

// Choices made while a pretend Stremio account can't be reached.
(globalThis as { location?: unknown }).location ??= { hostname: "localhost" };
const account = new Map<string, LibraryItem>();
let answer: "ok" | "down" | "empty" = "ok";
let writes = 0;
globalThis.fetch = (async (url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  if (answer === "down") throw new TypeError("no connection");
  if (String(url).endsWith("datastoreMeta"))
    return new Response(JSON.stringify({ result: [...account.keys()].map((id) => [id, ""]) }));
  if (String(url).endsWith("datastoreGet")) {
    const found = answer === "empty" ? [] : body.ids.flatMap((id: string) => account.get(id) ?? []);
    return new Response(JSON.stringify({ result: found }));
  }
  assert.ok(String(url).endsWith("datastorePut"));
  writes += 1;
  for (const item of body.changes) account.set(item._id, item);
  return new Response(JSON.stringify({ result: { success: true } }));
}) as typeof fetch;
const { markMovieWatchedStremio } = await import("../src/lib/stremio-watched-sync");
const { bookmarkInCloud } = await import("../src/lib/stremio-bookmark");
const { flushWriteQueue, cloudLibraryPut } = await import("../src/lib/stremio-write-queue");

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
let count = 0;
const film = () => {
  answer = "ok";
  writes = 0;
  count += 1;
  return { id: `tt99000${count}`, type: "movie", name: "Harbour Lights" } as Meta;
};
function held(meta: Meta, state: object = {}, change: object = {}, minutes = 60): LibraryItem {
  const item = {
    _id: meta.id,
    type: "movie",
    name: meta.name,
    removed: false,
    temp: false,
    _ctime: ago(900),
    _mtime: ago(minutes),
    state: { flaggedWatched: 0, timesWatched: 0, timeOffset: 0, duration: 6000, ...state },
    ...change,
  } as unknown as LibraryItem;
  account.set(meta.id, item);
  return structuredClone(item);
}
const at = (meta: Meta) => account.get(meta.id)!;
const mark = (meta: Meta, on = true) => markMovieWatchedStremio("key", meta, meta.id, on);
const save = (meta: Meta, on = true) =>
  bookmarkInCloud("key", meta.id, on, { type: meta.type, name: meta.name });

test("a film marked watched without a connection reaches the account", async () => {
  const meta = film();
  held(meta, { timeOffset: 700 });
  answer = "down";
  assert.equal(await mark(meta), false);
  answer = "ok";
  // Another device writes in the meantime; the mark goes on top of that.
  held(meta, { timeOffset: 900 }, { name: "New name" }, -1);
  await flushWriteQueue();
  assert.equal(at(meta).state!.flaggedWatched, 1);
  assert.equal(at(meta).state!.timesWatched, 1);
  assert.equal(at(meta).state!.timeOffset, 900);
  assert.equal(at(meta).name, "New name");
  await flushWriteQueue();
  assert.equal(writes, 1);
});

test("a film the account never had is marked later too, and not put on the watchlist", async () => {
  const meta = film();
  answer = "down";
  await mark(meta);
  answer = "ok";
  await flushWriteQueue();
  assert.equal(at(meta).state!.flaggedWatched, 1);
  assert.equal(at(meta).temp, true);
});

test("the last choice for a film counts", async () => {
  const meta = film();
  held(meta);
  answer = "down";
  await mark(meta);
  await mark(meta, false);
  await mark(meta);
  answer = "ok";
  await mark(meta, false);
  await flushWriteQueue();
  assert.equal(at(meta).state!.flaggedWatched, 0);
});

test("a title saved without a connection reaches the account, with its place there kept", async () => {
  const meta = film();
  held(meta, { timeOffset: 900 }, { removed: true, temp: true });
  answer = "down";
  await save(meta);
  answer = "ok";
  await flushWriteQueue();
  assert.deepEqual([at(meta).removed, at(meta).temp], [false, false]);
  assert.equal(at(meta).state!.timeOffset, 900);
  const fresh = film();
  answer = "down";
  await save(fresh);
  answer = "ok";
  await flushWriteQueue();
  assert.deepEqual([at(fresh).removed, at(fresh).temp, at(fresh).name], [false, false, fresh.name]);
});

test("a title taken off the watchlist without a connection leaves it, and stays off", async () => {
  const meta = film();
  held(meta, { timeOffset: 900 });
  answer = "down";
  await save(meta, false);
  answer = "ok";
  await flushWriteQueue();
  assert.deepEqual([at(meta).removed, at(meta).temp], [true, true]);
  assert.equal(at(meta).state!.timeOffset, 900);
  // One the account never had is not made just to be taken off.
  const never = film();
  answer = "down";
  await save(never, false);
  answer = "ok";
  await flushWriteQueue();
  assert.equal(account.has(never.id), false);
});

test("saved without a connection, then taken off with one: it does not come back", async () => {
  const meta = film();
  held(meta, {}, { removed: true, temp: true });
  answer = "down";
  await save(meta);
  answer = "ok";
  held(meta);
  await save(meta, false);
  await flushWriteQueue();
  assert.equal(at(meta).removed, true);
});

test("a place saved in between takes no waiting choice with it", async () => {
  const meta = film();
  const item = held(meta, {}, { removed: true, temp: true });
  answer = "down";
  await mark(meta);
  await save(meta);
  answer = "ok";
  const place = { ...item, _mtime: ago(-1), state: { ...item.state, timeOffset: 1234 } };
  assert.equal(await cloudLibraryPut("key", place as LibraryItem), true);
  await flushWriteQueue();
  assert.equal(at(meta).state!.flaggedWatched, 1);
  assert.equal(at(meta).state!.timeOffset, 1234);
  assert.equal(at(meta).removed, false);
});
