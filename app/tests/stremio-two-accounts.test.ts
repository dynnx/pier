import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type { Meta } from "../src/lib/cinemeta";
import type { LibraryItem } from "../src/lib/stremio";

// Pretend Stremio accounts behind their keys, and profiles that are signed in to them.
const events = new EventTarget();
Object.assign(globalThis, {
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  dispatchEvent: events.dispatchEvent.bind(events),
  location: { hostname: "localhost" },
});
await import("./_localstorage-stub.ts");

let jump = 0;
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a: unknown[]) {
    super(...((a.length ? a : [RealDate.now() + jump]) as [number]));
  }
  static now = () => RealDate.now() + jump;
} as DateConstructor;
const later = (minutes: number) => void (jump += minutes * 60_000);

const accounts = new Map<string, Map<string, LibraryItem>>();
/** Which account a key opens: a sign-in on another profile has its own key to the same one. */
const users: Record<string, string> = { "key-a": "ann", "key-a2": "ann", "key-b": "bo" };
const of = (user: string) => {
  if (!accounts.has(user)) accounts.set(user, new Map());
  return accounts.get(user)!;
};
let empty = false;
let puts = true;
let ms = 0;
let shown: Meta;
globalThis.fetch = (async (url: string, init?: { body?: string }) => {
  if (!init?.body) {
    if (!String(url).includes(`/meta/series/${shown.id}`)) return new Response("", { status: 404 });
    await new Promise((done) => setTimeout(done, 20));
    return new Response(JSON.stringify({ meta: shown }));
  }
  const body = JSON.parse(init.body);
  const account = of(users[body.authKey]);
  const reply = (result: unknown) => new Response(JSON.stringify({ result }));
  if (ms) await new Promise((done) => setTimeout(done, ms));
  if (String(url).endsWith("datastoreMeta"))
    return reply([...account].map(([id, item]) => [id, String(item._mtime)]));
  if (String(url).endsWith("datastoreGet"))
    return reply(empty ? [] : body.ids.flatMap((id: string) => account.get(id) ?? []));
  assert.ok(String(url).endsWith("datastorePut"));
  if (!puts) throw new TypeError("no connection");
  for (const item of body.changes) account.set(item._id, structuredClone(item));
  return reply({ success: true });
}) as typeof fetch;

const bits = await import("../src/lib/stremio-watched");
const sync = await import("../src/lib/stremio-watched-sync");
const queue = await import("../src/lib/stremio-write-queue");
const manual = await import("../src/lib/manual-watched");
const stremio = await import("../src/lib/stremio");
const pull = await import("../src/lib/stremio-watched-pull");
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
    "@/lib/stremio-marks": await import("../src/lib/stremio-marks"),
    "@/lib/stremio-item-lock": await import("../src/lib/stremio-item-lock"),
    "@/lib/watched-threshold": { isAnimePlayback: () => false, watchedThresholdForId: () => 85 },
  };
  new Function("require", "exports", outputText)((n: string) => known[n] ?? {}, player);
}

/** Opens a profile; `keys` says which key each profile is signed in with. */
let keys: Record<string, string> = {};
function open(profile: string, signedIn = keys) {
  keys = signedIn;
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: profile,
      profiles: Object.keys(keys).map((id, i) => ({ id, isPrimary: i === 0 })),
    }),
  );
  for (const [id, authKey] of Object.entries(keys))
    localStorage.setItem(
      `harbor.auth.${id}`,
      JSON.stringify({ authKey, user: { _id: users[authKey] } }),
    );
  events.dispatchEvent(new Event("harbor:active-profile-changed"));
}
let count = 0;
function show(): Meta {
  empty = false;
  puts = true;
  ms = 0;
  count += 1;
  const id = `tt88000${count}`;
  shown = {
    id,
    type: "series",
    name: "Lantern Bay",
    videos: Array.from({ length: 8 }, (_, i) => ({
      id: `${id}:1:${i + 1}`,
      season: 1,
      episode: i + 1,
      released: "2020-01-01T00:00:00.000Z",
    })),
  } as unknown as Meta;
  return shown;
}
const tick = (key: string, meta: Meta, episode: number) => {
  manual.setManualWatched(meta.id, 1, episode, true);
  const { watched, unwatched } = manual.manualEpisodeKeys(meta.id);
  return sync.setEpisodesWatchedStremio(key, meta, meta.id, meta.videos, watched, unwatched);
};
const play = (key: string, meta: Meta, episode: number) =>
  player.writeLibraryItem(
    key,
    { meta, episode: { season: 1, episode } },
    { durationSec: 1800, status: "playing" },
    null,
    meta.id,
    600,
    true,
  );
const marks = async (user: string, meta: Meta) =>
  [...(await bits.decodeWatchedEpisodes(of(user).get(meta.id)?.state?.watched, meta.videos))].map(
    (key) => Number(key.split(":")[1]),
  );

test("a show one account has is new to the other profile's account", async () => {
  const meta = show();
  open("p1", { p1: "key-a", p2: "key-b" });
  assert.equal(await tick("key-a", meta, 3), true);
  later(1);
  open("p2");
  assert.equal(await tick("key-b", meta, 1), true);
  assert.ok(await play("key-b", meta, 2));
  assert.deepEqual(await marks("bo", meta), [1]);
  assert.equal(of("bo").get(meta.id)?.state?.video_id, `${meta.id}:1:2`);
  assert.deepEqual(await marks("ann", meta), [3]);
});

test("the first account's titles are still known after another profile was open", async () => {
  const meta = show();
  open("p1", { p1: "key-a", p2: "key-b" });
  await tick("key-a", meta, 3);
  open("p2");
  await tick("key-b", show(), 1);
  open("p1");
  later(1);
  empty = true;
  assert.equal(await tick("key-a", meta, 4), false);
  assert.equal(await play("key-a", meta, 4), null);
  empty = false;
  await queue.flushWriteQueue();
  assert.deepEqual(await marks("ann", meta), [3, 4]);
});

test("one account in two profiles is one account", async () => {
  const meta = show();
  open("p1", { p1: "key-a", p2: "key-a2" });
  await tick("key-a", meta, 3);
  later(1);
  open("p2");
  empty = true;
  assert.equal(await tick("key-a2", meta, 1), false);
  assert.deepEqual(await marks("ann", meta), [3]);
  empty = false;
  await queue.flushWriteQueue();
  assert.deepEqual(await marks("ann", meta), [1, 3]);
});

test("somebody else signs in on the same profile", async () => {
  const meta = show();
  open("p1", { p1: "key-a" });
  await tick("key-a", meta, 3);
  later(1);
  open("p1", { p1: "key-b" });
  await tick("key-b", meta, 1);
  assert.ok((await marks("bo", meta)).includes(1));
  assert.deepEqual(await marks("ann", meta), [3]);
});

test("a write that waits goes to the account it was made for, whoever is signed in by then", async () => {
  const meta = show();
  open("p1", { p1: "key-a", p2: "key-b" });
  puts = false;
  await tick("key-a", meta, 3);
  puts = true;
  open("p2");
  await queue.flushWriteQueue();
  assert.deepEqual(await marks("ann", meta), [3]);
  assert.equal(of("bo").has(meta.id), false);
});

test("the profile changes while a mark is on its way", async () => {
  const meta = show();
  open("p1", { p1: "key-a", p2: "key-b" });
  ms = 20;
  const sending = tick("key-a", meta, 3);
  await new Promise((done) => setTimeout(done, 5));
  open("p2");
  assert.equal(await sending, true);
  ms = 0;
  assert.deepEqual(await marks("ann", meta), [3]);
  assert.equal(of("bo").has(meta.id), false);
  later(1);
  assert.equal(await tick("key-b", meta, 1), true);
  assert.deepEqual(await marks("bo", meta), [1]);
  // And the first account still counts as having it.
  open("p1");
  empty = true;
  assert.equal(await tick("key-a", meta, 4), false);
  empty = false;
  await queue.flushWriteQueue();
  assert.deepEqual(await marks("ann", meta), [3, 4]);
});

test("a title that an account's own later list lacks no longer waits for ever", async () => {
  const meta = show();
  open("p1", { p1: "key-a" });
  await tick("key-a", meta, 3);
  later(1);
  await stremio.libraryIfChanged("key-a");
  of("ann").delete(meta.id);
  empty = true;
  assert.equal(await tick("key-a", meta, 4), false);
  empty = false;
  await queue.flushWriteQueue();
  assert.equal(of("ann").has(meta.id), false);
  later(1);
  of("ann").set("tt1", { _id: "tt1", state: {} } as LibraryItem);
  await stremio.libraryIfChanged("key-a");
  await queue.flushWriteQueue();
  assert.deepEqual(await marks("ann", meta), [3, 4]);
});

test("marks kept by an older version count only when there is one account here", async () => {
  const meta = show();
  later(1);
  const old = JSON.stringify({ [meta.id]: { watched: "x", mtime: Date.now() } });
  localStorage.setItem("harbor.stremio.freshwatched.v1.old", old);
  open("old", { old: "key-a" });
  assert.equal(sync.accountHadTitle("key-a", meta.id), true);
  open("old", { old: "key-a", p2: "key-b" });
  assert.equal(sync.accountHadTitle("key-a", meta.id), false);
  assert.equal(sync.accountHadTitle("key-b", meta.id), false);
});

test("one account's marks don't land in a profile that was opened meanwhile", async () => {
  const meta = show();
  open("p1", { p1: "key-a", p2: "key-b" });
  await tick("key-a", meta, 3);
  const item = structuredClone(of("ann").get(meta.id)!);
  pull.reconcileRemoteWatched([item]);
  await new Promise((done) => setTimeout(done, 5));
  open("p2");
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(manual.manualWatchedState(meta.id, 1, 3), undefined);
  // The same account in the other profile still gets them.
  pull.reconcileRemoteWatched([item]);
  for (let i = 0; i < 100 && !manual.manualWatchedState(meta.id, 1, 3); i++)
    await new Promise((done) => setTimeout(done, 20));
  assert.equal(manual.manualWatchedState(meta.id, 1, 3), true);
});

test("only a viewing after the untick ticks an episode again, not any other change", async () => {
  const meta = show();
  open("p1", { p1: "key-a" });
  await tick("key-a", meta, 3);
  const item = structuredClone(of("ann").get(meta.id)!);
  later(1);
  // It was sent, and an older app then wrote its own list with the tick again.
  manual.setManualWatched(meta.id, 1, 3, false);
  manual.noteUntickedSent(meta.id, ["1:3"]);
  const answer = async (lastWatched?: string) => {
    later(1);
    const _mtime = new Date().toISOString();
    pull.reconcileRemoteWatched([{ ...item, _mtime, state: { ...item.state, lastWatched } }]);
    await new Promise((done) => setTimeout(done, 80));
    return manual.manualWatchedState(meta.id, 1, 3);
  };
  assert.equal(await answer(item.state.lastWatched), false);
  assert.equal(await answer(undefined), false);
  later(1);
  assert.equal(await answer(new Date().toISOString()), true);
});

const untick = (key: string, meta: Meta, episode: number) => {
  manual.setManualWatched(meta.id, 1, episode, false);
  const { watched, unwatched } = manual.manualEpisodeKeys(meta.id);
  return sync.setEpisodesWatchedStremio(key, meta, meta.id, meta.videos, watched, unwatched);
};
const nap = (time: number) => new Promise((done) => setTimeout(done, time));
/** Two profiles; the first one has these episodes marked, here and in its account. */
async function marked(other: string, ...episodes: number[]): Promise<Meta> {
  const meta = show();
  open("p1", { p1: "key-a", p2: other });
  for (const episode of episodes) await tick("key-a", meta, episode);
  later(1);
  return meta;
}

for (const [name, other] of [
  ["another account", "key-b"],
  ["the same account", "key-a2"],
]) {
  test(`an untick reaches its account when a profile with ${name} is opened at any moment`, async () => {
    for (let at = 0; at <= 24; at += 4)
      for (const back of [false, true]) {
        const meta = await marked(other, 3, 4);
        ms = 8;
        const sending = untick("key-a", meta, 3);
        await nap(at);
        open("p2");
        if (back) {
          await nap(4);
          open("p1");
        }
        await sending;
        assert.deepEqual(await marks("ann", meta), [4], `opened after ${at} ms, back: ${back}`);
        assert.equal(of("bo").has(meta.id), false);
        open("p1");
        assert.deepEqual([...manual.manualEpisodeKeys(meta.id).unsent], [], "nothing is left over");
      }
  });

  test(`quick ticks and an untick, then a profile with ${name}`, async () => {
    for (let at = 0; at <= 60; at += 6) {
      const meta = await marked(other);
      ms = 8;
      const sending = [1, 6, 2].map((episode) => tick("key-a", meta, episode));
      sending.push(untick("key-a", meta, 6));
      await nap(at);
      open("p2");
      await Promise.all(sending);
      assert.deepEqual(await marks("ann", meta), [1, 2], `opened after ${at} ms`);
      assert.equal(of("bo").has(meta.id), false);
    }
  });
}

test("an untick without an answer waits for its own account after the profile changed", async () => {
  for (const fail of ["read", "write"]) {
    const meta = await marked("key-b", 3, 4);
    ms = 10;
    if (fail === "read") empty = true;
    else puts = false;
    const sending = untick("key-a", meta, 3);
    open("p2");
    assert.equal(await sending, false);
    assert.deepEqual(await marks("ann", meta), [3, 4]);
    ms = 0;
    empty = false;
    puts = true;
    later(1);
    await tick("key-b", meta, 3);
    await queue.flushWriteQueue();
    assert.deepEqual(await marks("ann", meta), [4], fail);
    assert.deepEqual(await marks("bo", meta), [3], fail);
  }
});

test("an untick made just before the app closed goes along the next time", async () => {
  const meta = await marked("key-b", 3, 4);
  manual.setManualWatched(meta.id, 1, 3, false);
  open("p2");
  assert.deepEqual([...manual.manualEpisodeKeys(meta.id).unsent], []);
  await tick("key-b", meta, 3);
  open("p1");
  await tick("key-a", meta, 5);
  assert.deepEqual(await marks("ann", meta), [4, 5]);
  assert.deepEqual(await marks("bo", meta), [3]);
});

test("Nuvio is chosen while an untick is on its way: it waits for Stremio", async () => {
  for (let at = 0; at <= 24; at += 1) {
    const meta = await marked("key-b", 3, 4);
    ms = 10;
    const sending = untick("key-a", meta, 3);
    await nap(at);
    localStorage.setItem("harbor.account-provider", "nuvio");
    await sending;
    localStorage.removeItem("harbor.account-provider");
    later(1);
    await queue.flushWriteQueue();
    assert.deepEqual(await marks("ann", meta), [4], `chosen after ${at} ms`);
  }
});

test("what waits for one account is not taken off the next one signed in to the profile", async () => {
  const meta = await marked("key-b", 3, 4);
  of("bo").set(meta.id, structuredClone(of("ann").get(meta.id)!));
  manual.setManualWatched(meta.id, 1, 3, false);
  open("p1", { p1: "key-b" });
  await tick("key-b", meta, 5);
  assert.deepEqual(await marks("bo", meta), [3, 4, 5]);
  open("p1", { p1: "key-a" });
  await tick("key-a", meta, 6);
  assert.ok(!(await marks("ann", meta)).includes(3));
});

test("marks of the profile that is open now are not sent to the account of the one before", async () => {
  const meta = await marked("key-b", 3);
  open("p2");
  await tick("key-b", meta, 7);
  open("p1");
  const { syncSeriesWatchedToStremio } = await import("../src/lib/stremio-episode-watched");
  manual.setManualWatched(meta.id, 1, 4, true);
  // Without the episode list it is asked for first, and the profile changes meanwhile.
  const sending = syncSeriesWatchedToStremio({ ...meta, videos: undefined });
  open("p2");
  assert.equal(await sending, true);
  assert.deepEqual(await marks("ann", meta), [3, 4]);
});

test("marks dropped for a change of profile come when the first one is open again", async () => {
  const meta = await marked("key-b", 3);
  const item = structuredClone(of("ann").get(meta.id)!);
  open("p3", { p3: "key-a2", p2: "key-b" });
  pull.reconcileRemoteWatched([item]);
  open("p2");
  await nap(80);
  open("p3");
  pull.reconcileRemoteWatched([item]);
  for (let i = 0; i < 100 && !manual.manualWatchedState(meta.id, 1, 3); i++) await nap(5);
  assert.equal(manual.manualWatchedState(meta.id, 1, 3), true);
});

const { purgeStremioAccountData } = await import("../src/lib/auth");
const { holdRunningWrites } = await import("../src/lib/stremio-running-writes");
const { writeStremioSession } = await import("../src/lib/stremio-session");
/** What the sign-out button does to the open profile, and who signs in after it. */
const signOut = (then: Record<string, string> = {}) => {
  holdRunningWrites();
  writeStremioSession("p1", null);
  purgeStremioAccountData("p1");
  open("p1", then);
};

test("an untick still reaches its account when signing out right after it", async () => {
  for (const next of [{}, { p1: "key-b" }, { p1: "key-a2" }] as Array<Record<string, string>>)
    for (let at = 0; at <= 60; at += 6)
      for (const quick of [[], [1, 6, 2]]) {
        const meta = await marked("key-b", 3, 4);
        ms = 8;
        const sending = quick.map((episode) => tick("key-a", meta, episode));
        sending.push(untick("key-a", meta, 3));
        await nap(at);
        signOut(next);
        await Promise.all(sending);
        const why = `signed out after ${at} ms, ${quick.length} ticks, then ${JSON.stringify(next)}`;
        assert.deepEqual(await marks("ann", meta), [...quick, 4].sort(), why);
        assert.equal(of("bo").has(meta.id), false, why);
      }
});

/** Signs every other profile out, also the ones of the tests above. */
const onlySignedIn = (...profiles: string[]) => {
  for (const id of ["p1", "p2", "p3", "old", "new"])
    if (!profiles.includes(id)) localStorage.removeItem(`harbor.auth.${id}`);
};
/** Everything this device stores, as text. */
const stored = () =>
  Array.from({ length: localStorage.length }, (_, i) => {
    const name = localStorage.key(i)!;
    return `${name}=${localStorage.getItem(name)}`;
  }).join("\n");

test("signed out, a write that failed waits without its key for that same account", async (t) => {
  const said: string[] = [];
  for (const how of ["log", "warn", "error", "info", "debug"] as const)
    t.mock.method(console, how, (...words: unknown[]) => void said.push(words.map(String).join()));
  for (const fail of ["read", "write", "waiting"])
    for (const back of ["key-a", "key-a2"]) {
      const why = `${fail}, back with ${back}`;
      const meta = await marked("key-b", 3, 4);
      open("p1", { p1: "key-a" });
      onlySignedIn("p1");
      ms = 10;
      if (fail === "read") empty = true;
      else puts = false;
      const sending = untick("key-a", meta, 3);
      if (fail === "waiting") await sending;
      signOut();
      assert.doesNotMatch(stored(), /key-a/, `${why}: at once`);
      assert.equal(await sending, false);
      assert.doesNotMatch(stored(), /key-a/, `${why}: after it failed`);
      ms = 0;
      empty = false;
      puts = true;
      later(1);
      await queue.flushWriteQueue();
      assert.deepEqual(await marks("ann", meta), [3, 4], `${why}: nobody is signed in`);
      open("p1", { p1: "key-b" });
      await queue.flushWriteQueue();
      assert.deepEqual(await marks("ann", meta), [3, 4], `${why}: somebody else is`);
      assert.equal(of("bo").has(meta.id), false, why);
      signOut({ p1: back });
      await queue.flushWriteQueue();
      assert.deepEqual(await marks("ann", meta), [4], why);
      assert.equal(of("bo").has(meta.id), false, why);
      assert.ok(!localStorage.getItem("harbor.stremio.write-queue.v1")?.includes(meta.id), why);
    }
  assert.doesNotMatch(said.join("\n"), /key-[ab]/);
});

test("the same account on another profile sends what waits, also after a restart", async () => {
  const meta = await marked("key-a2", 3, 4);
  puts = false;
  onlySignedIn("p1");
  await untick("key-a", meta, 3);
  signOut();
  puts = true;
  assert.doesNotMatch(stored(), /key-a/);
  const url = new URL("../src/lib/stremio-write-queue.ts?next-start", import.meta.url).href;
  const next = (await import(url)) as typeof queue;
  open("p2", { p2: "key-a2" });
  later(1);
  await next.flushWriteQueue();
  assert.deepEqual(await marks("ann", meta), [4]);
});

test("a key that an older version left behind is taken off, and the backup has none", async () => {
  const meta = await marked("key-b", 3);
  puts = false;
  onlySignedIn("p1");
  await tick("key-a", meta, 5);
  const { buildBackup } = await import("../src/lib/backup");
  assert.doesNotMatch(JSON.stringify(await buildBackup()), /key-a/);
  localStorage.removeItem("harbor.auth.p1");
  const url = new URL("../src/lib/stremio-write-queue.ts?old-one", import.meta.url).href;
  const next = (await import(url)) as typeof queue;
  const every = globalThis.setInterval;
  globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
  next.startWriteQueueFlusher();
  globalThis.setInterval = every;
  assert.doesNotMatch(stored(), /key-a/);
  puts = true;
});

test("signing out while the episode list is still asked for", async () => {
  const { syncSeriesWatchedToStremio } = await import("../src/lib/stremio-episode-watched");
  const meta = await marked("key-b", 3, 4);
  manual.setManualWatched(meta.id, 1, 3, false);
  const sending = syncSeriesWatchedToStremio({ ...meta, videos: undefined });
  signOut();
  assert.equal(await sending, true);
  assert.deepEqual(await marks("ann", meta), [4]);
});
