import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type { Meta } from "../src/lib/cinemeta";
import type { LibraryItem } from "../src/lib/stremio";

// One pretend Stremio account that several devices write to. This device is the app's own code;
// the others write to the account directly. Nothing goes over the network.
let now = Date.parse("2026-12-20T12:00:00.000Z");
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args: unknown[]) {
    super(...((args.length ? args : [now]) as [number]));
  }
  static now = () => now;
} as DateConstructor;

const account = new Map<string, LibraryItem>();
(globalThis as { location?: unknown }).location ??= { hostname: "localhost" };
let online = true;
let putsWork = true;
let readsWork = true;
let answerMs = 0;
let emptyAnswer = false;
let lostAnswer = false;
let silent = false;
globalThis.fetch = (async (url: string, init: { body: string }) => {
  if (!String(url).includes("/api/datastore")) throw new TypeError("no connection");
  const body = JSON.parse(init.body) as { ids: string[]; changes: LibraryItem[] };
  const reading = String(url).endsWith("datastoreGet");
  if (silent) await new Promise(() => {});
  if (answerMs) await new Promise((done) => setTimeout(done, answerMs));
  if (!online || (reading ? !readsWork : !putsWork)) throw new TypeError("no connection");
  if (String(url).endsWith("datastoreMeta"))
    return new Response(JSON.stringify({ result: [...account.keys()].map((id) => [id, "1"]) }));
  if (reading && emptyAnswer) return new Response(JSON.stringify({ result: [] }));
  if (reading) {
    const found = body.ids.flatMap((id) => account.get(id) ?? []);
    return new Response(JSON.stringify({ result: found }));
  }
  assert.ok(String(url).endsWith("datastorePut"));
  for (const item of body.changes) account.set(item._id, structuredClone(item));
  if (lostAnswer) throw new TypeError("no connection");
  return new Response(JSON.stringify({ result: { success: true } }));
}) as typeof fetch;

const { decodeWatchedEpisodes, encodeWatchedEpisodes } = await import("../src/lib/stremio-watched");
const marks = await import("../src/lib/stremio-marks");
const sync = await import("../src/lib/stremio-watched-sync");
const queue = await import("../src/lib/stremio-write-queue");
const manual = await import("../src/lib/manual-watched");
const stremio = await import("../src/lib/stremio");
const locks = await import("../src/lib/stremio-item-lock");

type Write = (
  auth: string,
  src: unknown,
  snap: unknown,
  base: LibraryItem | null,
  id: string,
  position: number,
  terminal: boolean,
) => Promise<string | null>;
const player = {} as { writeLibraryItem: Write };
{
  const file = new URL("../src/views/player/hooks/use-stremio-sync.ts", import.meta.url);
  const source = readFileSync(file, "utf8").replaceAll("import.meta.env", "({DEV:false})");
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
  new Function("require", "exports", outputText)((name: string) => known[name] ?? {}, player);
}

const videosOf = (id: string) =>
  Array.from({ length: 12 }, (_, i) => ({
    id: `${id}:1:${i + 1}`,
    season: 1,
    episode: i + 1,
    released: "2020-01-01T00:00:00.000Z",
  }));
const keys = (...episodes: number[]) => new Set(episodes.map((n) => `1:${n}`));
let count = 0;
function show(): Meta {
  online = true;
  putsWork = true;
  readsWork = true;
  answerMs = 0;
  emptyAnswer = false;
  lostAnswer = false;
  count += 1;
  const id = `tt90000${count}`;
  return { id, type: "series", name: "Harbor Lights", videos: videosOf(id) } as unknown as Meta;
}
const iso = () => new RealDate(now).toISOString();

/** Another device leaves exactly these episodes marked. */
async function elsewhere(meta: Meta, episodes: number[], at = iso()): Promise<LibraryItem> {
  const item = {
    ...(account.get(meta.id) ?? { _id: meta.id, type: "series", name: meta.name, state: {} }),
    removed: false,
    temp: false,
    _mtime: at,
  } as LibraryItem;
  item.state = {
    ...item.state,
    watched: (await encodeWatchedEpisodes(keys(...episodes), meta.videos)) ?? undefined,
  } as LibraryItem["state"];
  account.set(meta.id, item);
  return structuredClone(item);
}
async function marked(meta: Meta): Promise<number[]> {
  const field = account.get(meta.id)?.state?.watched;
  return [...(await decodeWatchedEpisodes(field, meta.videos))].map((k) => Number(k.split(":")[1]));
}
/** This device sends its own marks, as when an episode is finished. */
const send = (meta: Meta) => {
  const { watched, unwatched } = manual.manualEpisodeKeys(meta.id);
  return sync.setEpisodesWatchedStremio("key", meta, meta.id, meta.videos, watched, unwatched);
};
const play = (meta: Meta, base: LibraryItem | null, episode: number, terminal = false) =>
  player.writeLibraryItem(
    "key",
    { meta, episode: { season: 1, episode } },
    { durationSec: 1800, status: "playing" },
    base,
    meta.id,
    600,
    terminal,
  );
const mark = (meta: Meta, episode: number, on: boolean) => {
  manual.setManualWatched(meta.id, 1, episode, on);
  return send(meta);
};
const later = (minutes: number) => void (now += minutes * 60_000);

test("finishing episode 5 keeps the marks of 1 to 4 this device has not read yet", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2, 3, 4]);
  later(5);
  manual.setManualWatched(meta.id, 1, 5, true);
  assert.equal(await send(meta), true);
  assert.deepEqual(await marked(meta), [1, 2, 3, 4, 5]);
});

test("playing on with a record from before the marks leaves them in the account", async () => {
  const meta = show();
  const old = await elsewhere(meta, []);
  later(5);
  await elsewhere(meta, [1, 2, 3, 4]);
  later(5);
  await play(meta, old, 5);
  assert.deepEqual(await marked(meta), [1, 2, 3, 4]);
});

test("closing the player while the account answers slowly keeps marks from elsewhere", async () => {
  const meta = show();
  const old = await elsewhere(meta, []);
  later(5);
  await elsewhere(meta, [1, 2, 3, 4]);
  later(5);
  answerMs = 450;
  await play(meta, old, 5, true);
  assert.deepEqual(await marked(meta), [1, 2, 3, 4]);
});

test("a device whose clock runs behind does not lose its marks to the ones sent from here", async () => {
  const meta = show();
  await elsewhere(meta, []);
  manual.setManualWatched(meta.id, 1, 5, true);
  await send(meta);
  await elsewhere(meta, [1, 2, 3, 4, 5], new RealDate(now - 120_000).toISOString());
  later(1);
  await play(meta, account.get(meta.id)!, 6);
  assert.deepEqual(await marked(meta), [1, 2, 3, 4, 5]);
});

test("an account that can't be read is not written over", async () => {
  const meta = show();
  const old = await elsewhere(meta, []);
  later(5);
  await elsewhere(meta, [1, 2, 3, 4]);
  later(5);
  readsWork = false;
  await play(meta, old, 5);
  assert.deepEqual(await marked(meta), [1, 2, 3, 4]);
  readsWork = true;
  await queue.flushWriteQueue();
  assert.deepEqual(await marked(meta), [1, 2, 3, 4]);
  assert.equal(account.get(meta.id)?.state?.timeOffset, 600_000, "the place arrives later");
});

test("a place kept while offline does not bring back the marks of that time", async () => {
  const meta = show();
  const old = await elsewhere(meta, []);
  online = false;
  later(5);
  await play(meta, old, 5);
  online = true;
  await elsewhere(meta, [1, 2, 3, 4], new RealDate(now - 60_000).toISOString());
  await queue.flushWriteQueue();
  assert.deepEqual(await marked(meta), [1, 2, 3, 4]);
});

for (const when of ["before", "after"])
  test(`a mark that could not be sent joins what came to the account ${when} it`, async () => {
    const meta = show();
    await elsewhere(meta, []);
    later(5);
    manual.setManualWatched(meta.id, 1, 5, true);
    putsWork = false;
    assert.equal(await send(meta), false);
    putsWork = true;
    const at = now + (when === "before" ? -60_000 : 60_000);
    await elsewhere(meta, [1, 2, 3, 4], new RealDate(at).toISOString());
    later(5);
    await queue.flushWriteQueue();
    assert.deepEqual(await marked(meta), [1, 2, 3, 4, 5]);
  });

test("a mark that waits is not lost when a place is saved after it", async () => {
  const meta = show();
  await elsewhere(meta, [1]);
  later(5);
  manual.setManualWatched(meta.id, 1, 5, true);
  putsWork = false;
  await send(meta);
  putsWork = true;
  later(1);
  await play(meta, structuredClone(account.get(meta.id)!), 6);
  await queue.flushWriteQueue();
  assert.deepEqual(await marked(meta), [1, 5]);
});

test("an old 'not watched' here leaves a newer mark from elsewhere", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2]);
  later(5);
  manual.setManualWatched(meta.id, 1, 2, false);
  await send(meta);
  assert.deepEqual(await marked(meta), [1]);
  later(60);
  await elsewhere(meta, [1, 2, 3]);
  later(60);
  manual.setManualWatched(meta.id, 1, 5, true);
  await send(meta);
  assert.deepEqual(await marked(meta), [1, 2, 3, 5]);
});

test("'not watched' still takes a mark off, also after a place was saved from here", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2]);
  later(5);
  manual.setManualWatched(meta.id, 1, 2, false);
  later(2);
  await play(meta, structuredClone(account.get(meta.id)!), 3);
  later(2);
  await send(meta);
  assert.deepEqual(await marked(meta), [1]);
});

test("a waiting 'not watched' waits for an account that can be read, and leaves the others alone", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2]);
  later(5);
  manual.setManualWatched(meta.id, 1, 1, false);
  manual.setManualWatched(meta.id, 1, 2, false);
  putsWork = false;
  assert.equal(await send(meta), false);
  putsWork = true;
  later(5);
  await elsewhere(meta, [1, 2, 3]);
  readsWork = false;
  await queue.flushWriteQueue();
  readsWork = true;
  assert.deepEqual(await marked(meta), [1, 2, 3]);
  await queue.flushWriteQueue();
  assert.deepEqual(await marked(meta), [3]);
});

test("a waiting 'not watched' still counts when nothing changed since", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2]);
  later(5);
  manual.setManualWatched(meta.id, 1, 2, false);
  putsWork = false;
  await send(meta);
  putsWork = true;
  later(5);
  await queue.flushWriteQueue();
  assert.deepEqual(await marked(meta), [1]);
});

test("a choice made just now counts, whatever the clock of the other device said", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2], new RealDate(now + 120_000).toISOString());
  const { id, videos } = meta;
  await sync.setEpisodesWatchedStremio("key", meta, id, videos, new Set(), keys(2), true);
  assert.deepEqual(await marked(meta), [1]);
});

test("marks that can't be read are left as they are, and the place still arrives", async () => {
  const meta = show();
  const item = await elsewhere(meta, [1]);
  later(5);
  manual.setManualWatched(meta.id, 1, 5, true);
  putsWork = false;
  await send(meta);
  await play(meta, item, 6);
  putsWork = true;
  account.get(meta.id)!.state!.watched = "not a list";
  await queue.flushWriteQueue();
  assert.equal(account.get(meta.id)?.state?.watched, "not a list");
  assert.equal(account.get(meta.id)?.state?.timeOffset, 600_000);
  await elsewhere(meta, [1, 2]);
  await queue.flushWriteQueue();
  assert.deepEqual(await marked(meta), [1, 2, 5]);
});

/** Each choice is sent at once, while the one before it is still on its way. */
async function quickly(meta: Meta, choices: Array<[episode: number, on: boolean]>) {
  answerMs = 30;
  const sent = [];
  for (const [episode, on] of choices) {
    manual.setManualWatched(meta.id, 1, episode, on);
    sent.push(send(meta));
    now += 100;
    await new Promise((done) => setTimeout(done, 5));
  }
  assert.ok((await Promise.all(sent)).every((ok) => ok === true));
}

test("episodes unticked quickly one after the other all leave a slow account", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2, 3, 4]);
  later(1);
  await quickly(meta, [
    [1, false],
    [2, false],
    [3, false],
  ]);
  assert.deepEqual(await marked(meta), [4]);
});

test("the last choice for an episode counts, however quickly it was changed", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2]);
  later(1);
  await quickly(meta, [
    [5, true],
    [5, false],
    [2, false],
    [2, true],
    [6, true],
  ]);
  assert.deepEqual(await marked(meta), [1, 2, 6]);
});

test("'not watched' counts when the other device's clock is ahead or it just saved a place", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2, 3], new RealDate(now + 120_000).toISOString());
  manual.setManualWatched(meta.id, 1, 2, false);
  await send(meta);
  assert.deepEqual(await marked(meta), [1, 3]);
  later(5);
  manual.setManualWatched(meta.id, 1, 3, false);
  later(1);
  await elsewhere(meta, [1, 3]);
  await send(meta);
  assert.deepEqual(await marked(meta), [1]);
});

test("'not watched' survives an unread account and a restart, and is only sent once", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2]);
  later(1);
  manual.setManualWatched(meta.id, 1, 2, false);
  readsWork = false;
  assert.equal(await send(meta), false);
  readsWork = true;
  manual.resetManualWatchedCache();
  assert.equal(await send(meta), true);
  assert.deepEqual(await marked(meta), [1]);
  // Marked again on a device whose clock is far behind: that is the newer choice.
  await elsewhere(meta, [1, 2], new RealDate(now - 3_600_000).toISOString());
  manual.setManualWatched(meta.id, 1, 7, true);
  await send(meta);
  assert.deepEqual(await marked(meta), [1, 2, 7]);
});

test("a list read before 'not watched' was sent does not tick the episode here again", () => {
  const meta = show();
  manual.setManualWatched(meta.id, 1, 2, false);
  manual.applyRemoteWatched(meta.id, [{ season: 1, episode: 2 }], []);
  assert.equal(manual.manualWatchedState(meta.id, 1, 2), false);
  manual.noteUntickedSent(meta.id, ["1:2"]);
  manual.applyRemoteWatched(meta.id, [{ season: 1, episode: 2 }], []);
  assert.equal(manual.manualWatchedState(meta.id, 1, 2), true);
});

test("a write that finishes after a profile change leaves the other profile's choices waiting", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2]);
  const open = (activeId: string) =>
    localStorage.setItem(
      "harbor.profiles.v1",
      JSON.stringify({ activeId, profiles: [{ id: "a", isPrimary: true }, { id: "b" }] }),
    );
  open("b");
  manual.setManualWatched(meta.id, 1, 2, false);
  open("a");
  answerMs = 30;
  manual.setManualWatched(meta.id, 1, 1, false);
  const sent = send(meta);
  open("b");
  await sent;
  assert.deepEqual(manual.manualEpisodeKeys(meta.id).unsent, keys(2));
  localStorage.removeItem("harbor.profiles.v1");
});

test("marks made without a connection arrive later, also for a title the account never had", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2]);
  account.get(meta.id)!.state!.timeOffset = 90_000;
  const fresh = show();
  online = false;
  for (const { id } of [meta, fresh]) manual.setManualWatched(id, 1, 5, true);
  manual.setManualWatched(meta.id, 1, 2, false);
  assert.equal(await send(meta), false);
  assert.equal(await send(fresh), false);
  online = true;
  await queue.flushWriteQueue();
  assert.deepEqual(await marked(meta), [1, 5]);
  assert.equal(account.get(meta.id)?.state?.timeOffset, 90_000, "the place is not touched");
  assert.deepEqual(await marked(fresh), [5]);
  assert.equal(account.get(fresh.id)?.name, "Harbor Lights");
  assert.equal(account.get(fresh.id)?.temp, true, "marking is not saving");
});

test("saving a title to the watchlist is not written over an empty answer", async () => {
  const meta = show();
  await elsewhere(meta, [1, 2]);
  await stremio.libraryIfChanged("key");
  emptyAnswer = true;
  const save = stremio.saveStremioBookmark("key", meta.id, { name: "Harbor Lights" }, true);
  await assert.rejects(save);
  emptyAnswer = false;
  assert.deepEqual(await marked(meta), [1, 2]);
  stremio.invalidateLibraryCache();
});

test("a place waits through an empty answer and the title stays in the library", async () => {
  const meta = show();
  const base = { ...(await elsewhere(meta, [1, 2])), _ctime: "2025-01-01T00:00:00.000Z" };
  later(1);
  emptyAnswer = true;
  await play(meta, base, 5);
  await queue.flushWriteQueue();
  assert.equal(account.get(meta.id)?.state?.timeOffset, undefined);
  emptyAnswer = false;
  await queue.flushWriteQueue();
  assert.equal(account.get(meta.id)?.state?.timeOffset, 600_000);
  assert.equal(account.get(meta.id)?.removed, false);
  assert.deepEqual(await marked(meta), [1, 2]);
});

test("the last place is on this device while an earlier write is still being sent", async () => {
  const meta = show();
  const base = await elsewhere(meta, [1]);
  later(1);
  putsWork = false;
  await play(meta, base, 4);
  putsWork = true;
  later(1);
  answerMs = 20;
  const sending = queue.flushWriteQueue();
  const leaving = play(meta, base, 5, true);
  const kept = JSON.parse(localStorage.getItem("harbor.stremio.write-queue.v1") ?? "[]") as Array<{
    item: LibraryItem;
  }>;
  const mine = kept.find(({ item }) => item._id === meta.id);
  assert.equal(mine?.item.state?.video_id, `${meta.id}:1:5`);
  await Promise.all([sending, leaving]);
  await queue.flushWriteQueue();
  assert.equal(account.get(meta.id)?.state?.video_id, `${meta.id}:1:5`);
  assert.deepEqual(await marked(meta), [1]);
  assert.ok(!localStorage.getItem("harbor.stremio.write-queue.v1")?.includes(meta.id));
});

for (const [name, first] of [
  ["an untick waited and it is ticked again", false],
  ["a tick waited and it is unticked", true],
] as const)
  test(`${name}: that stays when the player closes while it is sent`, async () => {
    for (let at = 0; at <= 60; at += 4) {
      const meta = show();
      await elsewhere(meta, first ? [1] : [1, 5]);
      if (!first) await mark(meta, 5, true);
      later(1);
      putsWork = false;
      await mark(meta, 5, first);
      putsWork = true;
      later(1);
      answerMs = 10;
      const sending = mark(meta, 5, !first);
      await new Promise((done) => setTimeout(done, at));
      const leaving = play(meta, structuredClone(account.get(meta.id)!), 2, true);
      await Promise.all([sending, leaving]);
      answerMs = 0;
      for (let i = 0; i < 2; i++) {
        later(5);
        await queue.flushWriteQueue();
      }
      assert.deepEqual(await marked(meta), first ? [1] : [1, 5], `closed after ${at} ms`);
      assert.equal(account.get(meta.id)?.state?.video_id, `${meta.id}:1:2`);
      assert.ok(!localStorage.getItem("harbor.stremio.write-queue.v1")?.includes(meta.id));
    }
  });

test("a waiting choice is sent once, also when the player closes meanwhile", async () => {
  for (let at = 0; at <= 24; at += 2) {
    const meta = show();
    const base = await elsewhere(meta, [1, 5]);
    await mark(meta, 5, true);
    later(1);
    putsWork = false;
    await mark(meta, 5, false);
    putsWork = true;
    later(1);
    answerMs = 8;
    const sending = queue.flushWriteQueue();
    await new Promise((done) => setTimeout(done, at));
    const leaving = play(meta, base, 2, true);
    await Promise.all([sending, leaving]);
    answerMs = 0;
    await queue.flushWriteQueue();
    assert.deepEqual(await marked(meta), [1], `closed after ${at} ms`);
    // Marked on another device after that.
    later(5);
    await elsewhere(meta, [1, 5]);
    await queue.flushWriteQueue();
    assert.deepEqual(await marked(meta), [1, 5], `closed after ${at} ms`);
  }
});

test("an untick arrived but its answer was lost: ticking it again counts", async () => {
  for (const between of [false, true]) {
    const meta = show();
    await elsewhere(meta, [1, 5]);
    await mark(meta, 5, true);
    later(1);
    lostAnswer = true;
    await mark(meta, 5, false);
    lostAnswer = false;
    assert.deepEqual(await marked(meta), [1]);
    later(1);
    const again = mark(meta, 5, true);
    if (between) void queue.flushWriteQueue();
    await again;
    later(5);
    await queue.flushWriteQueue();
    await queue.flushWriteQueue();
    assert.deepEqual(await marked(meta), [1, 5]);
  }
});

test("terminal flush does not depend on the strict GET, and still merges the bitfield", async () => {
  const meta = show();
  const base = await elsewhere(meta, [1]);
  later(1);
  await elsewhere(meta, [1, 2, 3]);
  later(1);
  // The account never answers and the app is gone before it could.
  silent = true;
  void play(meta, base, 4, true);
  const kept = localStorage.getItem("harbor.stremio.write-queue.v1");
  assert.ok(kept?.includes(`${meta.id}:1:4`), "the place is on this device at once");
  silent = false;
  later(5);
  // The app as it starts the next time: nothing but what was stored.
  const url = new URL("../src/lib/stremio-write-queue.ts?next-start", import.meta.url).href;
  const next = (await import(url)) as typeof queue;
  await next.flushWriteQueue();
  assert.equal(account.get(meta.id)?.state?.video_id, `${meta.id}:1:4`);
  assert.equal(account.get(meta.id)?.state?.timeOffset, 600_000);
  assert.deepEqual(await marked(meta), [1, 2, 3], "with a record from before the marks");
});
