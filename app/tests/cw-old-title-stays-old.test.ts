import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { Meta } from "../src/lib/cinemeta";
import type { LibraryItem } from "../src/lib/stremio";

// Cases of an independent tester: a pretend Stremio account, real time plus a jump, so answers take as long as they take.
let jump = 0;
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a: unknown[]) {
    super(...((a.length ? a : [RealDate.now() + jump]) as [number]));
  }
  static now = () => RealDate.now() + jump;
} as DateConstructor;
(globalThis as { location?: unknown }).location ??= { hostname: "localhost" };
const account = new Map<string, LibraryItem>();
let reads = true,
  puts = true,
  ms = 0,
  answer: "ok" | "empty" | "null" | "stateless" = "ok",
  hang = false;
let sent: LibraryItem[][] = [];
const wait = (n: number) => new Promise((r) => setTimeout(r, n));
globalThis.fetch = (async (url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  const reading = String(url).endsWith("datastoreGet");
  if (hang) await new Promise(() => {});
  if (ms) await wait(ms);
  const listing = String(url).endsWith("datastoreMeta");
  if (reading || listing ? !reads : !puts) throw new TypeError("no connection");
  if (listing)
    return new Response(JSON.stringify({ result: [...account.keys()].map((id) => [id, ""]) }));
  if (reading)
    return new Response(
      JSON.stringify({
        result:
          answer === "null"
            ? null
            : answer === "empty"
              ? []
              : body.ids.flatMap((id: string) => {
                  const item = account.get(id);
                  if (!item) return [];
                  return answer === "stateless" ? { ...item, state: undefined } : item;
                }),
      }),
    );
  assert.ok(String(url).endsWith("datastorePut"));
  sent.push(body.changes);
  for (const item of body.changes) account.set(item._id, structuredClone(item));
  return new Response(JSON.stringify({ result: { success: true } }));
}) as typeof fetch;
const bits = await import("../src/lib/stremio-watched");
const sync = await import("../src/lib/stremio-watched-sync");
const queue = await import("../src/lib/stremio-write-queue");
const manual = await import("../src/lib/manual-watched");
const stremio = await import("../src/lib/stremio");
const locks = await import("../src/lib/stremio-item-lock");
let count = 0;
function show(size = 12): Meta {
  reads = puts = true;
  ms = 0;
  answer = "ok";
  hang = false;
  sent = [];
  count += 1;
  const id = `tt88000${count}`;
  return {
    id,
    type: "series",
    name: "Lantern Bay",
    videos: Array.from({ length: size }, (_, i) => ({
      id: `${id}:1:${i + 1}`,
      season: 1,
      episode: i + 1,
      released: "2020-01-01T00:00:00.000Z",
    })),
  } as unknown as Meta;
}
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
async function elsewhere(m: Meta, eps: number[], shift = 0) {
  const old =
    account.get(m.id) ??
    ({ _id: m.id, type: "series", name: m.name, state: {} } as unknown as LibraryItem);
  const item = {
    ...old,
    removed: false,
    temp: false,
    _mtime: new RealDate(Date.now() + shift).toISOString(),
    state: {
      ...old.state,
      watched: await bits.encodeWatchedEpisodes(new Set(eps.map((n) => `1:${n}`)), m.videos),
    },
  } as LibraryItem;
  account.set(m.id, item);
  return structuredClone(item);
}
const got = async (m: Meta) =>
  [...(await bits.decodeWatchedEpisodes(account.get(m.id)?.state?.watched, m.videos))].map((k) =>
    Number(k.split(":")[1]),
  );
const send = (m: Meta) => {
  const k = manual.manualEpisodeKeys(m.id);
  return sync.setEpisodesWatchedStremio("key", m, m.id, m.videos, k.watched, k.unwatched);
};
const later = (min: number) => void (jump += min * 60_000);
const tick = (m: Meta, ep: number, on: boolean) => manual.setManualWatched(m.id, 1, ep, on);
const { sortCwFinal } = await import("../src/lib/cw-order");
const DAY = 24 * 60;
const key = (m: Meta, ep: number) => `${m.id}|1|${ep}`;
/** What another device of this person ticked, with its own time. */
const synced = (m: Meta, ep: number, at: number) =>
  manual.placeSyncedEpisodeMarks(new Map([[key(m, ep), at]]), new Map());
/** A show in the account that was last watched so many days ago. */
async function watched(m: Meta, eps: number[], days: number, place = eps.length + 1) {
  await elsewhere(m, eps);
  const at = new RealDate(Date.now() - days * DAY * 60_000).toISOString();
  const item = account.get(m.id)!;
  Object.assign(item, { _mtime: at });
  Object.assign(item.state!, {
    lastWatched: at,
    timeOffset: 600_000,
    duration: 1_800_000,
    video_id: `${m.id}:1:${place}`,
  });
  return Date.parse(at);
}
const lastWatched = (m: Meta) => Date.parse(String(account.get(m.id)!.state!.lastWatched));
const row = (...shows: Meta[]) =>
  sortCwFinal(shows.map((m) => structuredClone(account.get(m.id)!))).map((i) => i._id);

test("BUG 991: the page of an old show is open while marks of another title arrive", async () => {
  const old = show();
  const recent = show();
  const at = await watched(old, [1, 2, 3], 200);
  await watched(recent, [1], 1);
  // Its marks came from the account, which doesn't say when.
  manual.applyRemoteWatched(old.id, [1, 2, 3].map((episode) => ({ season: 1, episode })), []);
  assert.deepEqual(row(old, recent), [recent.id, old.id]);
  // The page writes its marks each time any mark changes.
  const before = manual.manualWatchedVersion();
  synced(recent, 1, Date.now() - DAY * 60_000);
  assert.notEqual(manual.manualWatchedVersion(), before);
  assert.equal(await send(old), true);
  assert.equal(lastWatched(old), at);
  assert.deepEqual(row(old, recent), [recent.id, old.id]);
  assert.deepEqual(await got(old), [1, 2, 3]);
  assert.equal(account.get(old.id)!.state!.timeOffset, 600_000);
});
test("BUG 991: old ticks from the other device keep the time they were made", async () => {
  const m = show();
  await watched(m, [1], 200);
  const at = Date.now() - 90 * DAY * 60_000;
  synced(m, 2, at);
  assert.equal(await send(m), true);
  assert.deepEqual(await got(m), [1, 2]);
  assert.equal(lastWatched(m), at);
});
test("a tick made now still brings the show to the front", async () => {
  const old = show();
  const recent = show();
  await watched(old, [1], 200);
  await watched(recent, [1], 1);
  const now = Date.now();
  tick(old, 2, true);
  await send(old);
  assert.ok(lastWatched(old) >= now);
  assert.deepEqual(row(old, recent), [old.id, recent.id]);
});
test("episodes picked from a menu count as watched now", async () => {
  const m = show();
  await watched(m, [1], 200);
  const now = Date.now();
  await sync.setEpisodesWatchedStremio("key", m, m.id, m.videos, new Set(["1:2"]), new Set(), true);
  assert.ok(lastWatched(m) >= now);
  assert.deepEqual(await got(m), [1, 2]);
});
test("BUG 991: unticking is not watching, and the untick still arrives", async () => {
  const m = show();
  const at = await watched(m, [1, 2], 200);
  tick(m, 2, false);
  await send(m);
  assert.deepEqual(await got(m), [1]);
  assert.equal(lastWatched(m), at);
});
test("BUG 991: a record that doesn't say when it was watched keeps its place in the row", async () => {
  const old = show();
  const recent = show();
  await watched(old, [1], 200);
  await watched(recent, [1], 1);
  delete account.get(old.id)!.state!.lastWatched;
  manual.applyRemoteWatched(old.id, [{ season: 1, episode: 1 }], []);
  await send(old);
  assert.deepEqual(row(old, recent), [recent.id, old.id]);
});
test("a tick from a clock that is ahead is not put in the future", async () => {
  const m = show();
  await watched(m, [1], 200);
  synced(m, 2, Date.now() + 3 * DAY * 60_000);
  await send(m);
  assert.ok(lastWatched(m) <= Date.now());
});
test("a newer time in the account is never set back", async () => {
  const m = show();
  synced(m, 1, Date.now() - 90 * DAY * 60_000);
  const at = await watched(m, [1], 2);
  await send(m);
  assert.equal(lastWatched(m), at);
});
for (const how of ["can't be read", "refuses the write"] as const)
  test(`BUG 991: no internet (${how}), app closed, then sent: the show stays old`, async () => {
    const m = show();
    await watched(m, [1], 200);
    const at = Date.now() - 90 * DAY * 60_000;
    synced(m, 2, at);
    if (how === "can't be read") reads = false;
    puts = false;
    assert.equal(await send(m), false);
    reads = puts = true;
    later(5);
    // Started again: this one only knows what is on disk.
    const again = `../src/lib/stremio-write-queue.ts?again=${count}`;
    const restarted = (await import(again)) as typeof queue;
    assert.notEqual(restarted, queue);
    await restarted.flushWriteQueue();
    assert.deepEqual(await got(m), [1, 2]);
    assert.ok(lastWatched(m) <= at + 1000);
  });
test("no internet: a title the account never had gets the time of its tick", async () => {
  const m = show();
  const at = Date.now() - 90 * DAY * 60_000;
  synced(m, 2, at);
  await send(m);
  assert.deepEqual(await got(m), [2]);
  assert.equal(lastWatched(m), at);
});
test("a tick made again here after an untick on a 1.6.1 device still reaches it", async () => {
  const m = show();
  await watched(m, [1, 2], 200);
  tick(m, 2, false);
  await send(m);
  const unticked = manual.unwatchedAt(m.id, 1, 2)!;
  later(60);
  tick(m, 2, true);
  await send(m);
  // The other device takes a mark back only when this time is later than its untick.
  assert.ok(lastWatched(m) > unticked);
  assert.deepEqual(await got(m), [1, 2]);
});
test("a wrong clock's time in the account goes once the show is ticked here", async () => {
  const m = show();
  const recent = show();
  await watched(m, [1], 3);
  account.get(m.id)!.state!.lastWatched = new RealDate(
    Date.now() + 30 * DAY * 60_000,
  ).toISOString();
  tick(m, 2, true);
  await send(m);
  assert.ok(lastWatched(m) <= Date.now());
  later(1);
  await watched(recent, [1], 0);
  assert.deepEqual(row(m, recent), [recent.id, m.id]);
});
test("a wrong clock's time doesn't bring a show to the front when only its page is open", async () => {
  const m = show();
  const at = await watched(m, [1], 90);
  account.get(m.id)!.state!.lastWatched = new RealDate(
    Date.now() + 30 * DAY * 60_000,
  ).toISOString();
  await send(m);
  assert.equal(lastWatched(m), at);
});
test("a clock two minutes ahead doesn't make a show that was just watched old", async () => {
  const m = show();
  synced(m, 1, Date.now() - 90 * DAY * 60_000);
  await watched(m, [1], -2 / DAY);
  await send(m);
  assert.ok(Date.now() - lastWatched(m) < 60_000);
});
test("a tick from the first round of syncing has no time, and 1970 is never sent", async () => {
  const m = show();
  synced(m, 1, 1000);
  await send(m);
  assert.deepEqual(await got(m), [1]);
  // It can't have been watched before it came out, and nothing says it was today.
  assert.equal(lastWatched(m), Date.parse("2020-01-01T00:00:00.000Z"));
  const known = show();
  const at = await watched(known, [1], 200);
  synced(known, 1, 1000);
  await send(known);
  assert.equal(lastWatched(known), at);
});
test("1970 that is in the account already is not taken for a time", async () => {
  const m = show();
  const at = await watched(m, [1], 200);
  account.get(m.id)!.state!.lastWatched = "1970-01-01T00:00:01.000Z";
  await send(m);
  assert.equal(lastWatched(m), at);
});
