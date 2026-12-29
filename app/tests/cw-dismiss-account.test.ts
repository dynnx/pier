import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { LibraryItem } from "../src/lib/stremio";

// A pretend Stremio account that another device also writes to.
(globalThis as { location?: unknown }).location ??= { hostname: "localhost" };
const account = new Map<string, LibraryItem>();
let answer: "ok" | "down" | "empty" = "ok";
let writes = 0;
globalThis.fetch = (async (url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  if (answer === "down") throw new TypeError("no connection");
  if (String(url).endsWith("datastoreGet")) {
    const found = answer === "empty" ? [] : body.ids.flatMap((id: string) => account.get(id) ?? []);
    return new Response(JSON.stringify({ result: found }));
  }
  assert.ok(String(url).endsWith("datastorePut"));
  writes += 1;
  for (const item of body.changes) account.set(item._id, item);
  return new Response(JSON.stringify({ result: { success: true } }));
}) as typeof fetch;
const { dismissCw } = await import("../src/lib/cw-dismiss");
const { flushWriteQueue } = await import("../src/lib/stremio-write-queue");

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
let count = 0;
function card(): LibraryItem {
  answer = "ok";
  writes = 0;
  count += 1;
  const id = `tt88000${count}`;
  const item = {
    _id: id,
    type: "series",
    name: "Lantern Bay",
    removed: false,
    temp: false,
    _ctime: ago(900),
    _mtime: ago(60),
    state: { video_id: `${id}:1:3`, timeOffset: 90_000, duration: 600_000, watched: "old marks" },
  } as unknown as LibraryItem;
  account.set(id, item);
  return structuredClone(item);
}
function elsewhere(item: LibraryItem, change: object, state: object, minutes = 10) {
  const held = account.get(item._id)!;
  const next = { ...held, ...change, _mtime: ago(minutes), state: { ...held.state, ...state } };
  account.set(item._id, next as LibraryItem);
}
const dismiss = (item: LibraryItem) => dismissCw(item, "key", { acknowledged: true });

test("taking a card off keeps what another device changed since it was drawn", async () => {
  const item = card();
  elsewhere(item, { removed: true, temp: true, name: "New name" }, { watched: "new marks" });
  assert.deepEqual(await dismiss(item), { sync: "synced" });
  const now = account.get(item._id)!;
  assert.equal(now.state!.timeOffset, 0);
  assert.equal(now.state!.watched, "new marks");
  assert.deepEqual([now.removed, now.temp, now.name], [true, true, "New name"]);
});

test("taking a card off leaves the place in another episode watched elsewhere", async () => {
  const item = card();
  elsewhere(item, {}, { video_id: `${item._id}:1:5`, timeOffset: 200_000 });
  await dismiss(item);
  assert.equal(account.get(item._id)!.state!.video_id, `${item._id}:1:5`);
  assert.equal(account.get(item._id)!.state!.timeOffset, 200_000);
  assert.equal(writes, 0);
});

for (const kind of ["down", "empty"] as const)
  test(`a card taken off while the account is ${kind} goes later, on what the account holds then`, async () => {
    const item = card();
    answer = kind;
    assert.deepEqual(await dismiss(item), { sync: "queued" });
    answer = "ok";
    assert.equal(writes, 0);
    elsewhere(item, { removed: true, temp: true, name: "New name" }, { watched: "new marks" });
    await flushWriteQueue();
    const now = account.get(item._id)!;
    assert.equal(now.state!.timeOffset, 0);
    assert.equal(now.state!.watched, "new marks");
    assert.deepEqual([now.removed, now.name], [true, "New name"]);
    await flushWriteQueue();
    assert.equal(writes, 1);
  });

test("a merged card clears each of its records the same way", async () => {
  const [a, b] = [card(), card()];
  elsewhere(b, {}, { watched: "new marks" });
  await dismiss({ ...a, cwMembers: [a, b] } as LibraryItem);
  for (const item of [a, b]) assert.equal(account.get(item._id)!.state!.timeOffset, 0);
  assert.equal(account.get(b._id)!.state!.watched, "new marks");
  assert.equal("cwMembers" in account.get(a._id)!, false);
});
