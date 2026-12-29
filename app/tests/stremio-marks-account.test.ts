import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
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
const marks = await import("../src/lib/stremio-marks");
const player = {} as { writeLibraryItem: (...a: unknown[]) => Promise<string | null> };
{
  const source = readFileSync(
    new URL("../src/views/player/hooks/use-stremio-sync.ts", import.meta.url),
    "utf8",
  ).replaceAll("import.meta.env", "({DEV:false})");
  const { outputText } = ts.transpileModule(`${source}\nexport { writeLibraryItem };`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const known: Record<string, unknown> = {
    "@/lib/stremio": stremio,
    "@/lib/stremio-write-queue": queue,
    "@/lib/stremio-watched-sync": sync,
    "@/lib/stremio-marks": marks,
    "@/lib/stremio-item-lock": locks,
    "@/lib/watched-threshold": { isAnimePlayback: () => false, watchedThresholdForId: () => 85 },
  };
  new Function("require", "exports", outputText)((n: string) => known[n] ?? {}, player);
}
let count = 0;
function show(size = 12): Meta {
  reads = puts = true;
  ms = 0;
  answer = "ok";
  hang = false;
  sent = [];
  count += 1;
  const id = `tt77000${count}`;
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
const play = (m: Meta, base: LibraryItem | null, ep: number, terminal = false, at = 600) =>
  player.writeLibraryItem(
    "key",
    { meta: m, episode: { season: 1, episode: ep } },
    { durationSec: 1800, status: "playing" },
    base,
    m.id,
    at,
    terminal,
  );
const later = (min: number) => void (jump += min * 60_000);
const tick = (m: Meta, ep: number, on: boolean) => manual.setManualWatched(m.id, 1, ep, on);
const copy = (m: Meta) => structuredClone(account.get(m.id)!);

// 1. The fault
test("fault 1: a place saved offline and sent later", async () => {
  const m = show();
  const old = await elsewhere(m, [1]);
  later(1);
  reads = puts = false;
  await play(m, old, 5);
  reads = puts = true;
  await elsewhere(m, [1, 2, 3, 4], -30_000);
  later(1);
  await queue.flushWriteQueue();
  assert.deepEqual(await got(m), [1, 2, 3, 4]);
  assert.equal(account.get(m.id)!.state!.timeOffset, 600_000);
});
test("fault 2: a slow account when leaving the player", async () => {
  const m = show();
  const old = await elsewhere(m, [1]);
  later(1);
  await elsewhere(m, [1, 2, 3]);
  later(1);
  ms = 600;
  await play(m, old, 5, true);
  assert.deepEqual(await got(m), [1, 2, 3]);
});
test("fault 3: can't be read, can be written", async () => {
  const m = show();
  const old = await elsewhere(m, [1]);
  later(1);
  await elsewhere(m, [1, 2, 3]);
  later(1);
  reads = false;
  await play(m, old, 5);
  reads = true;
  await queue.flushWriteQueue();
  assert.deepEqual(await got(m), [1, 2, 3]);
  assert.equal(account.get(m.id)!.state!.timeOffset, 600_000);
});
test("fault 4: the other clock is 10 minutes behind", async () => {
  const m = show();
  await elsewhere(m, []);
  later(1);
  tick(m, 5, true);
  await send(m);
  await elsewhere(m, [1, 2, 5], -600_000);
  later(1);
  await play(m, copy(m), 6);
  assert.deepEqual(await got(m), [1, 2, 5]);
});
test("fault 5: an old 'not watched' here against a newer mark", async () => {
  const m = show();
  await elsewhere(m, [1, 2]);
  later(1);
  tick(m, 2, false);
  await send(m);
  assert.deepEqual(await got(m), [1]);
  later(60);
  await elsewhere(m, [1, 2]);
  later(1);
  tick(m, 7, true);
  await send(m);
  assert.deepEqual(await got(m), [1, 2, 7]);
});
// 2. The opposite danger
test("unticking a whole season", async () => {
  const m = show(24);
  await elsewhere(m, range(1, 24));
  later(1);
  for (const n of range(1, 24)) tick(m, n, false);
  assert.equal(await send(m), true);
  assert.deepEqual(await got(m), []);
  later(1);
  await play(m, copy(m), 3, true);
  assert.deepEqual(await got(m), []);
});
test("a whole season unticked, write refused, place saved, then sent", async () => {
  const m = show(24);
  await elsewhere(m, range(1, 24));
  later(1);
  for (const n of range(1, 24)) tick(m, n, false);
  puts = false;
  assert.equal(await send(m), false);
  puts = true;
  later(1);
  await play(m, copy(m), 3);
  await queue.flushWriteQueue();
  assert.deepEqual(await got(m), []);
  assert.equal(account.get(m.id)!.state!.timeOffset, 600_000);
});
test("unticking three episodes one after the other while the account answers slowly", async () => {
  const m = show();
  await elsewhere(m, range(1, 6));
  later(1);
  ms = 300;
  const jobs = [];
  for (const n of [1, 2, 3]) {
    tick(m, n, false);
    jobs.push(send(m));
    await wait(100);
  }
  await Promise.all(jobs);
  assert.deepEqual(await got(m), [4, 5, 6]);
});
test("ticking one and at once unticking another, slow account", async () => {
  const m = show();
  await elsewhere(m, range(1, 3));
  later(1);
  ms = 300;
  tick(m, 5, true);
  const a = send(m);
  await wait(100);
  tick(m, 2, false);
  const b = send(m);
  await Promise.all([a, b]);
  assert.deepEqual(await got(m), [1, 3, 5]);
});
test("tick by mistake, untick at once, slow account", async () => {
  const m = show();
  await elsewhere(m, [1]);
  later(1);
  ms = 300;
  tick(m, 5, true);
  const a = send(m);
  await wait(100);
  tick(m, 5, false);
  const b = send(m);
  await Promise.all([a, b]);
  assert.deepEqual(await got(m), [1]);
});
test("untick while the other device's clock is 2 minutes ahead", async () => {
  const m = show();
  await elsewhere(m, [1, 2, 3], 120_000);
  await wait(20);
  tick(m, 2, false);
  await send(m);
  assert.deepEqual(await got(m), [1, 3]);
});
test("untick here while another device saves a place in the same show", async () => {
  const m = show();
  await elsewhere(m, [1, 2, 3]);
  later(1);
  tick(m, 2, false);
  await wait(20);
  await elsewhere(m, [1, 2, 3]);
  await send(m);
  assert.deepEqual(await got(m), [1, 3]);
});
test("two devices at once: untick 2 here, tick 6 there", async () => {
  const m = show();
  await elsewhere(m, [1, 2]);
  later(1);
  await elsewhere(m, [1, 2, 6]);
  await wait(20);
  tick(m, 2, false);
  await send(m);
  assert.deepEqual(await got(m), [1, 6]);
});
test("a refused tick, then unticked, never comes back", async () => {
  const m = show();
  await elsewhere(m, [1]);
  later(1);
  tick(m, 5, true);
  puts = false;
  await send(m);
  later(1);
  tick(m, 5, false);
  await send(m);
  puts = true;
  await queue.flushWriteQueue();
  assert.deepEqual(await got(m), [1]);
});
test("a refused untick, then ticked again, stays ticked", async () => {
  const m = show();
  await elsewhere(m, [1, 5]);
  later(1);
  tick(m, 5, false);
  puts = false;
  await send(m);
  later(1);
  tick(m, 5, true);
  await send(m);
  puts = true;
  await queue.flushWriteQueue();
  assert.deepEqual(await got(m), [1, 5]);
});
test("a refused untick, then a tick that lands, still leaves", async () => {
  const m = show();
  await elsewhere(m, [1, 5]);
  later(1);
  tick(m, 5, false);
  puts = false;
  await send(m);
  puts = true;
  later(1);
  tick(m, 7, true);
  await send(m);
  await queue.flushWriteQueue();
  assert.deepEqual(await got(m), [1, 7]);
});
for (const size of [600, 1500])
  test(`${size} episodes: one tick changes one, one request carries one title`, async () => {
    const m = show(size);
    await elsewhere(m, range(1, size - 100));
    const before = copy(m);
    later(1);
    tick(m, size, true);
    await send(m);
    assert.deepEqual(await got(m), [...range(1, size - 100), size]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].length, 1);
    assert.equal(account.get(m.id)!.name, before.name);
    assert.equal(account.get(m.id)!.removed, false);
    later(1);
    tick(m, 300, false);
    await send(m);
    assert.deepEqual(await got(m), [...range(1, 299), ...range(301, size - 100), size]);
    tick(m, 301, true);
    puts = false;
    later(1);
    tick(m, 302, false);
    await send(m);
    puts = true;
    console.log(
      `queue for one show of ${size}: ${localStorage.getItem("harbor.stremio.write-queue.v1")!.length} characters`,
    );
    await queue.flushWriteQueue();
    assert.deepEqual(await got(m), [...range(1, 299), 301, ...range(303, size - 100), size]);
  });
// 3. BUG 17: missing or unread is never empty
for (const kind of ["empty", "null", "stateless"] as const) {
  test(`one ${kind} answer when a mark is sent, marks known here`, async () => {
    const m = show();
    await elsewhere(m, [1, 2, 3]);
    later(1);
    tick(m, 4, true);
    await send(m);
    later(1);
    answer = kind;
    tick(m, 5, true);
    await send(m);
    answer = "ok";
    await queue.flushWriteQueue();
    const now = await got(m);
    assert.ok(
      [1, 2, 3, 4].every((n) => now.includes(n)),
      `left: ${now}`,
    );
  });
  test(`one ${kind} answer when a mark is sent, marks not known here`, async () => {
    const m = show();
    await elsewhere(m, [1, 2, 3]);
    later(1);
    answer = kind;
    tick(m, 5, true);
    await send(m);
    answer = "ok";
    await queue.flushWriteQueue();
    const now = await got(m);
    assert.ok(
      [1, 2, 3].every((n) => now.includes(n)),
      `left: ${now}`,
    );
  });
  test(`one ${kind} answer while playing`, async () => {
    const m = show();
    const old = await elsewhere(m, [1]);
    later(1);
    await elsewhere(m, [1, 2, 3]);
    later(1);
    answer = kind;
    await play(m, old, 5);
    answer = "ok";
    await queue.flushWriteQueue();
    const now = await got(m);
    assert.ok(
      [1, 2, 3].every((n) => now.includes(n)),
      `left: ${now} removed ${account.get(m.id)!.removed}`,
    );
  });
  test(`one ${kind} answer when a waiting write goes out`, async () => {
    const m = show();
    const old = await elsewhere(m, [1]);
    later(1);
    reads = puts = false;
    await play(m, old, 5);
    reads = puts = true;
    await elsewhere(m, [1, 2, 3], -30_000);
    later(1);
    answer = kind;
    await queue.flushWriteQueue();
    answer = "ok";
    await queue.flushWriteQueue();
    const now = await got(m);
    assert.ok(
      [1, 2, 3].every((n) => now.includes(n)),
      `left: ${now} removed ${account.get(m.id)!.removed}`,
    );
    assert.equal(account.get(m.id)!.removed, false);
  });
}
// 4. Time and the last place
test("time to leave the player", async () => {
  const out: string[] = [];
  for (const speed of [50, 300, 1000]) {
    const m = show();
    const old = await elsewhere(m, [1]);
    later(1);
    ms = speed;
    const t = performance.now();
    await play(m, old, 5, true);
    out.push(`${speed} ms per answer: ${Math.round(performance.now() - t)} ms`);
    assert.equal(account.get(m.id)!.state!.timeOffset, 600_000);
    ms = 0;
    later(1);
    puts = false;
    await play(m, copy(m), 5);
    puts = true;
    later(1);
    ms = speed;
    const f = queue.flushWriteQueue();
    await wait(5);
    const u = performance.now();
    await play(m, copy(m), 5, true, 900);
    out.push(`  during a waiting write: ${Math.round(performance.now() - u)} ms`);
    await f;
    ms = 0;
    await queue.flushWriteQueue();
    assert.equal(account.get(m.id)!.state!.timeOffset, 900_000, "the last place wins");
  }
  console.log(out.join("\n"));
});
test("a place that can't be read or written is kept on this device at once", async () => {
  const m = show();
  const old = await elsewhere(m, [1]);
  later(1);
  reads = false;
  await play(m, old, 5, true);
  const kept = JSON.parse(localStorage.getItem("harbor.stremio.write-queue.v1")!) as {
    item: LibraryItem;
  }[];
  const direct = account.get(m.id)!.state!.timeOffset === 600_000;
  assert.ok(
    direct || kept.some((p) => p.item._id === m.id && p.item.state!.timeOffset === 600_000),
  );
  reads = true;
  await queue.flushWriteQueue();
  assert.equal(account.get(m.id)!.state!.timeOffset, 600_000);
});
// 5. The player never got the account's record
for (const kind of ["down", "empty"] as const)
  test(`a place with no record from the account (${kind}) waits and goes on top of it`, async () => {
    const m = show();
    await elsewhere(m, [1, 2, 3]);
    const old = account.get(m.id)!;
    old.name = "Its own name";
    Object.assign(old.state!, { timesWatched: 4, lastVidReleased: "2020-02-02", timeOffset: 1 });
    // Known here, so an empty answer is no real one.
    if (kind === "empty") {
      tick(m, 4, true);
      await send(m);
    }
    later(1);
    if (kind === "down") reads = puts = false;
    else answer = "empty";
    assert.equal(await play(m, null, 5, true), null);
    reads = puts = true;
    answer = "ok";
    await queue.flushWriteQueue();
    const now = account.get(m.id)!;
    assert.equal(now.state!.timeOffset, 600_000);
    assert.equal(now.state!.video_id, `${m.id}:1:5`);
    const kept = now.state as Record<string, unknown>;
    assert.deepEqual([kept.timesWatched, kept.lastVidReleased], [4, "2020-02-02"]);
    assert.deepEqual([now.removed, now.temp], [false, false]);
    const marked = await got(m);
    assert.ok(
      [1, 2, 3].every((n) => marked.includes(n)),
      `left: ${marked}`,
    );
  });

test("a first place in a new title made without a connection arrives later", async () => {
  const m = show();
  reads = puts = false;
  assert.equal(await play(m, null, 1, true), null);
  reads = puts = true;
  await queue.flushWriteQueue();
  assert.equal(account.get(m.id)?.state?.timeOffset, 600_000);
});
// Last, because its write never ends.
test("quitting while the account hangs", async () => {
  const m = show();
  const old = await elsewhere(m, [1]);
  later(1);
  hang = true;
  void play(m, old, 5, true);
  await wait(50);
  const kept = localStorage.getItem("harbor.stremio.write-queue.v1") ?? "";
  hang = false;
  assert.ok(kept.includes(m.id), "the place is nowhere yet");
});
