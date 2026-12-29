import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// What a person takes off in Stremio's own app is passed on, with Stremio's time. The marks alone
// say nothing: a title that was only watched carries the same ones.
type Item = Record<string, unknown> & { _id: string };
(globalThis as { location?: unknown }).location ??= { hostname: "localhost" };
let account: Item[] = [];
let down = false;
let during: (() => unknown) | null = null;
globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
  if (!String(input).includes("strem.io")) throw new Error("No network in this test");
  if (down) return new Response("", { status: 500 });
  const name = String(input).split("/").pop();
  const body = JSON.parse(init?.body ?? "{}");
  let result: unknown = [];
  if (name === "datastoreMeta") result = account.map((item) => [item._id, item._mtime]);
  if (name === "datastoreGet")
    result = account.filter((item) => body.all || body.ids.includes(item._id));
  if (name === "datastorePut")
    for (const item of body.changes as Item[])
      account = [...account.filter((held) => held._id !== item._id), item];
  const answer = JSON.stringify({ result });
  if (name === "datastoreGet" && body.all) await during?.();
  return new Response(answer, { status: 200 });
}) as unknown as typeof fetch;

const watchlist = await import("../src/lib/watchlist");
const { refreshWatchlistAggregates } = await import("../src/lib/watchlist-sync");
const stremio = await import("../src/lib/stremio");
const { healCorruptAnimeEntries } = await import("../src/lib/anime-cw-repair");
const { noteRestored } = await import("../src/lib/tv-link/cleared");
const { look, readBook, syncAnswer } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");
const cw = await import("../src/lib/local-cw");
const { isTakenOffKey } = await import("../src/lib/taken-off");
type SyncStores = Parameters<typeof syncLines>[0];

const DAY = 86_400_000;
const START = Date.parse("2026-12-20T10:00:00Z");
let now = START;
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...given: unknown[]) {
    super(...((given.length > 0 ? given : [now]) as [number]));
  }
  static now = () => now;
} as DateConstructor;
test.after(() => (globalThis.Date = RealDate));

const lines = () =>
  syncLines({
    watchlist: watchlist.readLocalEntries,
    setWatchlist: watchlist.placeSyncedWatchlist,
    watching: () => cw.listLocalCw(undefined, "p1"),
    saveWatching: (entry) => cw.saveLocalCw(entry, "p1"),
    clearWatching: (id) => cw.clearLocalCw(id, "p1"),
    takenOff: takenOffHere(() => "p1"),
    playing: () => null,
  } as Partial<SyncStores> as SyncStores).filter(({ key }) =>
    ["watch|", "watchlist|"].includes(key),
  );
let book = readBook(null, now);
const see = () => look(book, lines(), now);
const key = (id: string) => `watchlist|${id}`;
const here = () => watchlist.readLocalEntries().map((entry) => entry.id);
const iso = (at: number) => new Date(at).toISOString();
const saved = (id: string, at: number, more = {}): Item => ({
  _id: id,
  type: "movie",
  name: id,
  removed: false,
  temp: false,
  _mtime: iso(at),
  state: { timeOffset: 0, duration: 0 },
  ...more,
});
/** Someone changes a title at Stremio with another app. */
function elsewhere(id: string, more: object): void {
  account = account.map((item) => (item._id === id ? { ...item, ...more } : item));
}
const removed = (at: number, temp = false) => ({ removed: true, temp, _mtime: iso(at) });
const ask = (key = "key-1") => refreshWatchlistAggregates(key, false, false);
const signIn = (user: string, authKey: string) =>
  localStorage.setItem("harbor.auth.p1", JSON.stringify({ authKey, user: { _id: user } }));

/** Two films on both lists, known from an answer and told to the other devices. */
async function start() {
  localStorage.clear();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "p1", profiles: [{ id: "p1", isPrimary: true }] }),
  );
  signIn("u1", "key-1");
  now += 30 * DAY;
  down = false;
  during = null;
  account = [saved("tt1", now - DAY), saved("tt2", now - DAY)];
  book = readBook(null, now);
  now -= DAY;
  for (const id of ["tt1", "tt2"])
    watchlist.placeSyncedWatchlist({ id, type: "movie", name: id }, true);
  see();
  now += DAY;
  await ask();
  see();
  now += 3_600_000;
}
async function next() {
  now += 600_000;
  await ask();
  now += 1000;
  see();
}

for (const temp of [false, true])
  test(`a removal at Stremio is passed on with its own time (temp ${temp})`, async () => {
    await start();
    const at = now - 1_800_000;
    elsewhere("tt1", removed(at, temp));
    await next();
    assert.deepEqual(here(), ["tt2"]);
    // Not by hand here, so without that mark.
    assert.deepEqual(book.items[key("tt1")], { at, v: null });
    assert.notEqual(book.items[key("tt2")].v, null);
  });

test("a removal at Stremio never clears a place", async () => {
  await start();
  const place = {
    id: "tt1",
    type: "movie" as const,
    name: "tt1",
    positionMs: 6e5,
    durationMs: 6e6,
  };
  cw.saveLocalCw({ ...place, t: now - 7_200_000 }, "p1");
  see();
  elsewhere("tt1", removed(now - 1000));
  await next();
  assert.deepEqual(here(), ["tt2"]);
  assert.equal(cw.listLocalCw(undefined, "p1").length, 1);
  assert.notEqual(book.items["watch|tt1|tt1"].v, null);
});

test("a title goes under every name it has here, but not while Stremio lists one of them", async () => {
  await start();
  watchlist.placeSyncedWatchlist(
    { id: "tmdb:movie:1", type: "movie", name: "One", imdbId: "tt1" },
    true,
  );
  see();
  now += 1000;
  await ask();
  elsewhere("tt1", removed(now + 1000));
  await next();
  assert.deepEqual(here(), ["tt2"]);
  assert.equal(book.items[key("tmdb:movie:1")].v, null);

  await start();
  watchlist.placeSyncedWatchlist(
    { id: "tmdb:movie:1", type: "movie", name: "One", imdbId: "tt1" },
    true,
  );
  account.push(saved("tmdb:movie:1", now));
  now += 1000;
  await ask();
  elsewhere("tt1", removed(now + 1000));
  await next();
  assert.equal(here().length, 3);
});

test("without a time that can be used it goes here only", async () => {
  for (const _mtime of [undefined, "", "soon", iso(now + 900 * DAY)]) {
    await start();
    elsewhere("tt1", { removed: true, _mtime });
    await next();
    assert.deepEqual(here(), ["tt2"], String(_mtime));
    assert.notEqual(book.items[key("tt1")].v, null, String(_mtime));
    await next();
    assert.deepEqual(here(), ["tt2"]);
  }
});

// What is no removal.
const NONE: Array<[string, () => unknown]> = [
  ["a title that is only missing", () => (account = account.slice(1))],
  ["an empty answer", () => (account = [])],
  ["no answer", () => (down = true)],
  ["watched and not saved", () => elsewhere("tt1", { temp: true, _mtime: iso(now) })],
  ["no later time", () => elsewhere("tt1", { removed: true })],
  [
    "another account",
    () => {
      signIn("u2", "key-2");
      account = [saved("tt1", now, removed(now)), saved("tt2", now)];
    },
  ],
  [
    "missing first and marked later",
    async () => {
      const [first] = account;
      account = account.slice(1);
      await ask();
      account.push({ ...first, ...removed(now) });
    },
  ],
];
for (const [what, act] of NONE)
  test(`no removal: ${what}`, async () => {
    await start();
    await act();
    now += 600_000;
    await ask(JSON.parse(localStorage.getItem("harbor.auth.p1")!).authKey);
    see();
    assert.deepEqual(here(), ["tt1", "tt2"]);
    for (const id of here()) assert.notEqual(book.items[key(id)].v, null);
  });

test("the first look gives none, whatever is marked", async () => {
  await start();
  const kept = "harbor.stremio.listed.v1:harbor.watchlist.v1.p1";
  assert.ok(localStorage.getItem(kept));
  assert.ok(isTakenOffKey(kept), "it stays out of a backup");
  localStorage.removeItem(kept);
  elsewhere("tt1", removed(now, true));
  await next();
  await next();
  assert.deepEqual(here(), ["tt1", "tt2"]);
});

test("a title put back here after the removal stays, also when it was watched since", async () => {
  await start();
  elsewhere("tt1", removed(now, true));
  watchlist.placeSyncedWatchlist({ id: "tt1", name: "" }, false);
  now += 60_000;
  watchlist.placeSyncedWatchlist({ id: "tt1", type: "movie", name: "tt1" }, true);
  // Watching it writes the whole title again, still marked as removed.
  elsewhere("tt1", removed(now + 60_000, true));
  await next();
  await next();
  assert.deepEqual(here().sort(), ["tt1", "tt2"]);
  assert.notEqual(book.items[key("tt1")].v, null);
});

test("a title put back on another device after the removal comes back whole", async () => {
  await start();
  const id = "tmdb:movie:3";
  watchlist.placeSyncedWatchlist({ id, type: "movie", name: "Three", imdbId: "tt3" }, true);
  see();
  account.push(saved("tt3", now));
  now += 1000;
  await ask();
  const back = now + 60_000;
  // The sync told this device of it already; nothing changed here, as it was never gone.
  book.items[key(id)] = { ...book.items[key(id)], at: back };
  elsewhere("tt3", removed(now + 120_000, true));
  for (let n = 0; n < 2; n++) {
    await next();
    assert.deepEqual(here().sort(), [id, "tt1", "tt2"]);
    assert.equal(watchlist.readLocalEntries().find((entry) => entry.id === id)?.imdbId, "tt3");
    assert.equal(book.items[key(id)].at, back);
    assert.notEqual(book.items[key(id)].v, null);
  }
});

test("watched again after the removal: it goes once and can be put back", async () => {
  await start();
  elsewhere("tt1", removed(now, true));
  await next();
  assert.deepEqual(here(), ["tt2"]);
  now += 60_000;
  watchlist.placeSyncedWatchlist({ id: "tt1", type: "movie", name: "tt1" }, true);
  see();
  elsewhere("tt1", removed(now + 60_000, true));
  await next();
  assert.deepEqual(here().sort(), ["tt1", "tt2"]);
});

test("what this device itself writes as removed takes nothing off its own list", async () => {
  const ways: Array<() => Promise<unknown>> = [
    () => stremio.removeStremioBookmark("key-1", "tt1"),
    () => stremio.removeStremioLibraryItem("key-1", "tt1"),
    () => {
      // What it looks for: a tt id with an anime episode.
      elsewhere("tt1", { state: { timeOffset: 0, duration: 0, video_id: "kitsu:1:2" } });
      return healCorruptAnimeEntries("key-1", [account.find(({ _id }) => _id === "tt1")] as never);
    },
  ];
  for (const way of ways) {
    await start();
    now += 1000;
    await way();
    assert.equal(account.find((item) => item._id === "tt1")?.removed, true);
    await next();
    assert.deepEqual(here(), ["tt1", "tt2"]);
  }
});

test("an answer from before this device's own removal or save doesn't count", async () => {
  await start();
  now += 1000;
  during = async () => {
    during = null;
    now += 1000;
    await stremio.removeStremioBookmark("key-1", "tt1");
    now += 1000;
  };
  await next();
  await next();
  assert.deepEqual(here(), ["tt1", "tt2"]);
});

test("a title added here and taken off at Stremio before the next answer goes too", async () => {
  await start();
  watchlist.placeSyncedWatchlist({ id: "tt3", type: "movie", name: "tt3" }, true);
  see();
  now += 1000;
  await stremio.saveStremioBookmark("key-1", "tt3", { type: "movie", name: "tt3" });
  now += 60_000;
  const at = now;
  elsewhere("tt3", removed(at));
  await next();
  assert.deepEqual(here(), ["tt1", "tt2"]);
  assert.deepEqual(book.items[key("tt3")], { at, v: null });
});

/** Another device put tt3 on the list at `at`, by its clock; this one hears of it now. */
function told(at: number): void {
  const items = { [key("tt3")]: { at, v: { type: "movie", name: "tt3", poster: "" } } };
  syncAnswer(
    { book, lines: lines(), save: () => {}, stremio: false } as never,
    { v: 1, items },
    now,
  );
  assert.ok(here().includes("tt3"));
}

for (const [clock, wrong] of [
  ["right", 0],
  ["a day behind", -DAY],
] as const)
  test(`put on elsewhere, heard of after a look, then taken off at Stremio (clock ${clock})`, async () => {
    await start();
    const put = now + wrong;
    account.push(saved("tt3", put));
    now += 20_000;
    await ask();
    now += 10_000;
    told(put + 400);
    see();
    const [entry] = watchlist.readLocalEntries().filter(({ id }) => id === "tt3");
    assert.equal(entry.addedAt, now, "shown and sorted as before");
    now += 3_600_000;
    elsewhere("tt3", removed(now));
    await next();
    assert.deepEqual(here(), ["tt1", "tt2"]);
  });

test("put on elsewhere and watched there before this device looked, then taken off at Stremio", async () => {
  await start();
  const put = now;
  now += 3_600_000;
  account.push(saved("tt3", now));
  now += 20_000;
  await ask();
  now += 10_000;
  told(put);
  see();
  now += 3_600_000;
  elsewhere("tt3", removed(now));
  await next();
  assert.deepEqual(here(), ["tt1", "tt2"]);
});

for (const [what, at] of [
  ["after the removal", () => now],
  ["at a time still to come", () => now + DAY],
  ["by a clock an hour behind", () => now - 3_600_000],
  ["by a clock a day behind", () => now - DAY],
] as const)
  test(`a title that was only at Stremio, put on elsewhere ${what}, stays`, async () => {
    await start();
    account.push(saved("tt3", now - 30 * DAY));
    await ask();
    now += 60_000;
    elsewhere("tt3", removed(now));
    now += 60_000;
    // That device has no Stremio, so nothing changes there.
    told(at());
    await next();
    await next();
    assert.deepEqual(here(), ["tt1", "tt2", "tt3"]);
  });

test("a title from another device without a time that can be used stays", async () => {
  for (const at of [undefined, 0, Number.NaN, now + 900 * DAY]) {
    await start();
    account.push(saved("tt3", now));
    now += 20_000;
    await ask();
    now += 10_000;
    watchlist.placeSyncedWatchlist({ id: "tt3", type: "movie", name: "tt3" }, true, at);
    elsewhere("tt3", removed(now + 60_000));
    await next();
    assert.deepEqual(here(), ["tt1", "tt2", "tt3"], String(at));
  }
});

for (const again of [false, true])
  test(`a title from another device ${again ? "chosen here since stays" : "leaves"}`, async () => {
    await start();
    account.push(saved("tt3", now));
    now += 20_000;
    await ask();
    now += 10_000;
    const film = { id: "tt3", type: "movie", name: "tt3" };
    watchlist.placeSyncedWatchlist(film, true, now - 25_000);
    now += 60_000;
    if (again) watchlist.setLocalWatchlistAcknowledged(film, true);
    elsewhere("tt3", removed(now + 60_000));
    await next();
    assert.deepEqual(here(), again ? ["tt1", "tt2", "tt3"] : ["tt1", "tt2"]);
  });

test("what left with a removal at Stremio comes back whole, with the time of the other device", async () => {
  await start();
  const poster = "https://fixture.invalid/one.jpg";
  watchlist.removeFromWatchlist("tt1");
  watchlist.addToWatchlist({ id: "tt1", type: "movie", name: "One", poster });
  now += 60_000;
  account = account.map((item) => (item._id === "tt1" ? saved("tt1", now) : item));
  now += 1000;
  await ask();
  elsewhere("tt1", removed(now + 60_000));
  await next();
  assert.deepEqual(here(), ["tt2"]);
  const at = now - 30_000;
  watchlist.placeSyncedWatchlist({ id: "tt1", type: "movie", name: "One" }, true, at);
  const entry = watchlist.readLocalEntries().find(({ id }) => id === "tt1")!;
  assert.deepEqual(
    [entry.poster, entry.addedAt, entry.putOn, entry.syncedAt],
    [poster, now, at, at],
  );
});

test("what a backup brought back is not taken off by a removal from before it", async () => {
  await start();
  elsewhere("tt1", removed(now));
  now += 60_000;
  noteRestored();
  await next();
  await next();
  assert.deepEqual(here(), ["tt1", "tt2"]);
});

test("taken off by hand here keeps its own time and mark", async () => {
  await start();
  watchlist.removeFromWatchlist("tt1");
  const at = now;
  elsewhere("tt1", removed(now + 1000, true));
  await next();
  assert.deepEqual(book.items[key("tt1")], { at, v: null, h: 1 });
});

/**
 * A phone that is signed in to the same Stremio, and took part of what it sees there as a removal
 * by the person. It tells this device through one that has no Stremio, as `title` was before.
 */
function phoneSays(id: string, title: { at: number; v: unknown }) {
  const mark = account.find((item) => item._id === id)!;
  assert.equal(mark.removed, true);
  const at = Date.parse(String(mark._mtime));
  assert.ok(at > title.at);
  const items = { [key("tt1")]: { at, v: null } };
  const host = { book, lines: lines(), save: () => {}, stremio: true };
  const answer = syncAnswer(host, { v: 1, items, stremio: false }, now) as { body?: unknown };
  const text = typeof answer.body === "string" ? answer.body : JSON.stringify(answer);
  return { at, text };
}
const ONLY_THERE: Array<[string, () => Promise<unknown>]> = [
  [
    "only Stremio unticked in the menu of a title",
    // What the menu does for Stremio (media-provider-actions).
    () => stremio.removeStremioBookmark("key-1", "tt1", true),
  ],
  [
    "the clean-up after Nuvio",
    () => stremio.expungeLeachedNuvioItemsFromStremio("key-1", ["tt1", "tt8"]),
  ],
];
for (const [what, act] of ONLY_THERE) {
  test(`${what}: a phone that reads it as a removal doesn't take the title off`, async () => {
    await start();
    const title = { ...book.items[key("tt1")] };
    await act();
    now += 1000;
    const { at, text } = phoneSays("tt1", title);
    assert.deepEqual(here(), ["tt1", "tt2"]);
    const held = book.items[key("tt1")];
    assert.ok(held.v !== null && held.at > at && held.at <= at + 5, JSON.stringify(held));
    assert.ok(text.includes("watchlist|tt1"), "and the phone hears that it is on");
    // Only what is on Pier's own list.
    assert.equal(book.items[key("tt8")], undefined);
    const { at: same } = book.items[key("tt2")];
    assert.ok(same < at);
    now += 60_000;
    see();
    assert.equal(book.items[key("tt1")].at, held.at, "said once");
  });

  test(`${what}: taking it off here afterwards still counts`, async () => {
    await start();
    await act();
    now += 1000;
    watchlist.removeFromWatchlist("tt1");
    const at = now;
    now += 1000;
    see();
    assert.deepEqual(book.items[key("tt1")], { at, v: null, h: 1 });
  });
}

test("what isn't on Pier's own list gets no line from a removal at Stremio only", async () => {
  await start();
  watchlist.removeFromWatchlist("tt1");
  const at = now;
  await stremio.removeStremioBookmark("key-1", "tt1");
  now += 1000;
  see();
  assert.deepEqual(book.items[key("tt1")], { at, v: null, h: 1 });
});

test("a title kept here under another name is said to be on as well", async () => {
  await start();
  const id = "tmdb:movie:3";
  watchlist.placeSyncedWatchlist({ id, type: "movie", name: "Three", imdbId: "tt3" }, true);
  account.push(saved("tt3", now));
  now += 1000;
  see();
  await ask();
  now += 1000;
  await stremio.removeStremioBookmark("key-1", "tt3");
  const at = now;
  now += 1000;
  see();
  assert.ok(book.items[key(id)].at > at && book.items[key(id)].at <= at + 5);
});

test("the repair of an anime entry with another app is no removal", async () => {
  for (const video of ["kitsu:1:2", "mal:1:2", "anilist:1:2", "anidb:1:2"]) {
    await start();
    const state = { timeOffset: 0, duration: 0, video_id: video };
    elsewhere("tt1", { ...removed(now), state });
    await next();
    await next();
    assert.deepEqual(here(), ["tt1", "tt2"], video);
    assert.notEqual(book.items[key("tt1")].v, null);
  }
});
