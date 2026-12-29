import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { LibraryItem } from "../src/lib/stremio";

// A card at episode 5, while another device has begun episode 60 and this one has not heard of it.
let jump = 0;
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a: unknown[]) {
    super(...((a.length ? a : [RealDate.now() + jump]) as [number]));
  }
  static now = () => RealDate.now() + jump;
} as DateConstructor;
const later = (seconds: number) => void (jump += seconds * 1000);

(globalThis as { location?: unknown }).location ??= { hostname: "localhost" };
/** Which account a key opens: two profiles can have their own key to the same one. */
const users: Record<string, string> = { "key-a": "ann", "key-a2": "ann", "key-b": "bo" };
const accounts = new Map<string, Map<string, LibraryItem>>();
const of = (user: string) => {
  if (!accounts.has(user)) accounts.set(user, new Map());
  return accounts.get(user)!;
};
let online = true;
let puts = true;
let writes = 0;
/** What happens elsewhere before the account answers. */
let meanwhile: (() => void) | null = null;
globalThis.fetch = (async (url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  const account = of(users[body.authKey]);
  if (!online) throw new TypeError("no connection");
  if (String(url).endsWith("datastoreGet")) {
    meanwhile?.();
    meanwhile = null;
    const found = body.ids.flatMap((id: string) => account.get(id) ?? []);
    return new Response(JSON.stringify({ result: structuredClone(found) }));
  }
  assert.ok(String(url).endsWith("datastorePut"));
  if (!puts) throw new TypeError("no connection");
  writes += 1;
  for (const item of body.changes) account.set(item._id, structuredClone(item));
  return new Response(JSON.stringify({ result: { success: true } }));
}) as typeof fetch;

const { writeStremioSession } = await import("../src/lib/stremio-session");
const { dismissCw, isCwDismissed } = await import("../src/lib/cw-dismiss");
const { flushWriteQueue, cloudLibraryPut } = await import("../src/lib/stremio-write-queue");
const { readResumeEntry, saveResumeMs } = await import("../src/lib/resume");

type Person = { id: string; key?: string; shares?: string };
function people(list: Person[], open = list[0].id): void {
  const profiles = list.map(({ id, shares }, at) => ({
    id,
    name: id,
    isPrimary: at === 0,
    shareStremioWith: shares ?? null,
  }));
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: open, profiles }));
  for (const { id, key } of list)
    writeStremioSession(
      id,
      key ? JSON.stringify({ authKey: key, user: { _id: users[key] } }) : null,
    );
}

const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
let count = 0;
function begun(minutes = 60, user = "ann"): LibraryItem {
  localStorage.clear();
  people([{ id: "p1", key: "key-a" }]);
  online = true;
  puts = true;
  writes = 0;
  meanwhile = null;
  count += 1;
  const id = `tt98600${count}`;
  const item = {
    _id: id,
    type: "series",
    name: "Lantern Bay",
    removed: false,
    temp: false,
    _ctime: at(900),
    _mtime: at(minutes),
    state: {
      lastWatched: at(minutes),
      video_id: `${id}:1:5`,
      timeOffset: 90_000,
      duration: 600_000,
      watched: "marks",
    },
  } as unknown as LibraryItem;
  of(user).set(id, item);
  return structuredClone(item);
}
/** Another device goes to episode 60, or changes something else. */
function elsewhere(
  item: LibraryItem,
  minutes: number,
  state: object = {},
  change = {},
  user = "ann",
) {
  const held = of(user).get(item._id)!;
  const place = {
    lastWatched: at(minutes),
    video_id: `${item._id}:1:60`,
    timeOffset: 200_000,
    ...state,
  };
  const next = { ...held, _mtime: at(minutes), ...change, state: { ...held.state, ...place } };
  of(user).set(item._id, next as LibraryItem);
}
const held = (item: LibraryItem, user = "ann") => structuredClone(of(user).get(item._id)!);
const place = (item: LibraryItem, user = "ann") => {
  const { video_id, timeOffset } = held(item, user).state!;
  return [Number(String(video_id).split(":")[2]), timeOffset];
};
const takeOff = (item: LibraryItem, key = "key-a") => dismissCw(item, key, { acknowledged: true });

test("a card taken off right now also ends the newer episode it had not heard of", async () => {
  const item = begun();
  elsewhere(item, 10, { watched: "new marks" }, { name: "New name" });
  assert.deepEqual(await takeOff(item), { sync: "synced" });
  assert.deepEqual(place(item), [60, 0]);
  const now = held(item);
  assert.deepEqual([now.name, now.state!.watched], ["New name", "new marks"]);
  assert.deepEqual([now.removed, now.temp], [false, false]);
});

test("it ends it in a merged card too", async () => {
  const item = begun();
  elsewhere(item, 10);
  await takeOff({ ...item, cwMembers: [item] } as LibraryItem);
  assert.deepEqual(place(item), [60, 0]);
  assert.equal(isCwDismissed(held(item)), true);
});

test("a tick made elsewhere before the take-off changes nothing about that", async () => {
  const item = begun();
  elsewhere(item, 10, { watched: "new marks" }, { _mtime: at(1) });
  await takeOff(item);
  assert.deepEqual(place(item), [60, 0]);
});

test("a place begun after the take-off stays", async () => {
  const item = begun();
  meanwhile = () => {
    later(3);
    elsewhere(item, 0);
  };
  await takeOff(item);
  assert.deepEqual(place(item), [60, 200_000]);
  assert.equal(writes, 0);
  assert.equal(isCwDismissed(held(item)), false);
});

test("a place that looks newer because that clock is ahead stays", async () => {
  const item = begun();
  elsewhere(item, -30);
  await takeOff(item);
  assert.deepEqual(place(item), [60, 200_000]);
});

for (const [what, lastWatched] of [
  ["no", undefined],
  ["an unreadable", "soon"],
] as const)
  test(`a place with ${what} time stays`, async () => {
    const item = begun();
    elsewhere(item, 10, { lastWatched });
    await takeOff(item);
    assert.deepEqual(place(item), [60, 200_000]);
    assert.equal(writes, 0);
  });

test("an answer that took long is no answer for right now", async () => {
  const item = begun();
  elsewhere(item, 10);
  meanwhile = () => later(20);
  await takeOff(item);
  assert.deepEqual(place(item), [60, 200_000]);
  assert.equal(writes, 0);
});

test("sent later: a newer episode than the card's stays, an older one is ended", async () => {
  for (const [minutes, left] of [
    [30, 200_000],
    [90, 0],
  ]) {
    const item = begun(60);
    online = false;
    assert.deepEqual(await takeOff(item), { sync: "queued" });
    online = true;
    elsewhere(item, minutes);
    later(120);
    await flushWriteQueue();
    assert.deepEqual(place(item), [60, left]);
    assert.equal(isCwDismissed(held(item)), left === 0);
    await flushWriteQueue();
    assert.equal(writes, left ? 0 : 1);
  }
});

test("sent later, an older episode is ended although the title was changed since", async () => {
  const item = begun(60);
  online = false;
  await takeOff(item);
  online = true;
  later(600);
  elsewhere(item, 90, {}, { _mtime: at(1), name: "New name" });
  const changed = Date.parse(held(item)._mtime);
  await flushWriteQueue();
  assert.deepEqual(place(item), [60, 0]);
  assert.equal(held(item).name, "New name");
  assert.equal(Date.parse(held(item)._mtime), changed + 1);
});

test("sent later, it has the time of the tap and does not cover what was begun since", async () => {
  const item = begun(60);
  online = false;
  const tapped = Date.now();
  await takeOff(item);
  online = true;
  elsewhere(item, 90);
  later(3600);
  await flushWriteQueue();
  assert.ok(Math.abs(Date.parse(held(item)._mtime) - tapped) < 2000);
});

test("read, but not written: it waits and ends that episode later", async () => {
  const item = begun();
  elsewhere(item, 10);
  puts = false;
  assert.deepEqual(await takeOff(item), { sync: "queued" });
  assert.deepEqual(place(item), [60, 200_000]);
  assert.equal(isCwDismissed(held(item)), true);
  puts = true;
  later(120);
  await flushWriteQueue();
  assert.deepEqual(place(item), [60, 0]);
});

test("its minute is kept here with its old time, but not over one of this device", async () => {
  const item = begun();
  elsewhere(item, 10);
  const time = Date.parse(String(held(item).state!.lastWatched));
  await takeOff(item);
  const kept = readResumeEntry(item._id, 1, 60)!;
  assert.deepEqual([kept.ms, kept.t], [200_000, time]);
  assert.equal(readResumeEntry(item._id, 1, 5), null);

  const own = begun();
  saveResumeMs(own._id, 50_000, 1, 60, undefined, undefined, undefined, "p1", Date.now() - 1000);
  elsewhere(own, 10);
  await takeOff(own);
  assert.equal(readResumeEntry(own._id, 1, 60)!.ms, 50_000);
});

for (const [how, second] of [
  ["both signed in", { id: "p2", key: "key-a2" }],
  ["one sharing it", { id: "p2", shares: "p1" }],
] as const)
  test(`a place in an account two people here use stays (${how})`, async () => {
    const item = begun();
    people([{ id: "p1", key: "key-a" }, second]);
    elsewhere(item, 10);
    await takeOff(item);
    assert.deepEqual(place(item), [60, 200_000]);
    assert.equal(writes, 0);
  });

test("two people with their own accounts: only the one's own is ended and hidden", async () => {
  const item = begun();
  const both = [
    { id: "p1", key: "key-a" },
    { id: "p2", key: "key-b" },
  ];
  people(both);
  of("bo").set(item._id, held(item));
  elsewhere(item, 10);
  elsewhere(item, 10, {}, {}, "bo");
  await takeOff(item);
  assert.deepEqual(place(item), [60, 0]);
  assert.deepEqual(place(item, "bo"), [60, 200_000]);
  people(both, "p2");
  assert.equal(isCwDismissed(held(item, "bo")), false);
  people(both, "p1");
  assert.equal(isCwDismissed(held(item)), true);
});

test("sent while the other one's profile is open, the minute doesn't go to that one", async () => {
  const item = begun(60);
  const both = [
    { id: "p1", key: "key-a" },
    { id: "p2", key: "key-b" },
  ];
  people(both);
  online = false;
  await takeOff(item);
  online = true;
  elsewhere(item, 90);
  people(both, "p2");
  later(120);
  await flushWriteQueue();
  assert.deepEqual(place(item), [60, 0]);
  assert.equal(readResumeEntry(item._id, 1, 60), null);
  people(both, "p1");
  assert.equal(isCwDismissed(held(item)), true);
});

test("a take-off that waits since 1.6.1 is sent the same way", async () => {
  const item = begun(60);
  const waiting = { ...item, _mtime: at(0), state: { ...item.state, timeOffset: 0 } };
  await cloudLibraryPut("key-a", waiting as LibraryItem, {
    later: true,
    known: true,
    cleared: true,
  });
  elsewhere(item, 30);
  later(120);
  await flushWriteQueue();
  assert.deepEqual(place(item), [60, 200_000]);
});

test("a card from a clock that is ahead does not hide what is played on right after", async () => {
  const item = begun(-4);
  elsewhere(item, 10);
  await takeOff({ ...item, cwMembers: [item] } as LibraryItem);
  assert.equal(isCwDismissed(held(item)), true);
  later(30);
  elsewhere(item, 0, { timeOffset: 100_000 });
  assert.equal(isCwDismissed(held(item)), false);
});

test("finished on an iPhone, which leaves no place, its kept minute brings no card back", async () => {
  const item = begun();
  elsewhere(item, 10);
  await takeOff(item);
  later(60);
  elsewhere(item, 0, { timeOffset: 0 });
  assert.equal(isCwDismissed(held(item)), true);
  // Finished the one before it: this one is up next, which is no place either.
  assert.equal(isCwDismissed({ ...held(item), upNext: true }), false);
  // Ticked there, the next episode may follow; watched on here, it is back.
  elsewhere(item, 0, { timeOffset: 0, flaggedWatched: 1 });
  assert.equal(isCwDismissed(held(item)), false);
  elsewhere(item, 0, { timeOffset: 0, flaggedWatched: 0 });
  saveResumeMs(item._id, 210_000, 1, 60);
  assert.equal(isCwDismissed(held(item)), false);
});

// Last: the second copy of the module takes the place of the first one.
test("the ended episode stays hidden here after a restart, and returns when it is watched on", async () => {
  const item = begun();
  elsewhere(item, 10);
  const seen = held(item);
  await takeOff(item);
  const url = new URL("../src/lib/cw-dismiss.ts?restart", import.meta.url).href;
  const next = (await import(url)) as { isCwDismissed: typeof isCwDismissed };
  for (const hidden of [isCwDismissed, next.isCwDismissed]) {
    assert.equal(hidden(seen), true);
    assert.equal(hidden(held(item)), true);
    assert.equal(hidden(item), true);
  }
  later(60);
  elsewhere(item, 0, { timeOffset: 260_000 });
  for (const hidden of [isCwDismissed, next.isCwDismissed]) assert.equal(hidden(held(item)), false);
});
