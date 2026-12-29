import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./_localstorage-stub.ts";

// Every way to take something off by hand has to reach the other devices, and nothing else may.
let answer: (url: string) => unknown = () => {
  throw new Error("No network in this test");
};
globalThis.fetch = (async (url: unknown) => {
  const value = answer(String(url));
  return { ok: true, status: 200, json: async () => value, text: async () => "" };
}) as unknown as typeof fetch;

const cw = await import("../src/lib/local-cw");
const watchlist = await import("../src/lib/watchlist");
const lists = await import("../src/lib/custom-lists");
const nuvio = await import("../src/lib/nuvio/nuvio-library");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client");
const { look, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");
type SyncStores = Parameters<typeof syncLines>[0];

const ME = "p1";
const film = (n: number) => ({ id: `tt${n}`, type: "movie" as const, name: `Film ${n}` });
const lines = () =>
  syncLines({
    watchlist: watchlist.readLocalEntries,
    setWatchlist: watchlist.placeSyncedWatchlist,
    watching: () => cw.listLocalCw(undefined, ME),
    saveWatching: (entry) => cw.saveLocalCw(entry, ME),
    clearWatching: (id) => cw.clearLocalCw(id, ME),
    takenOff: takenOffHere(() => ME),
    playing: () => null,
    lists: lists.readLists,
    putList: lists.putList,
  } as Partial<SyncStores> as SyncStores).filter(({ key }) =>
    ["watch|", "watchlist|", "list|"].includes(key),
  );
const profiles = (more = {}) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ME, profiles: [{ id: ME, isPrimary: true, ...more }] }),
  );
const place = (n: number, t: number, positionMs = 600_000) =>
  cw.saveLocalCw({ ...film(n), positionMs, durationMs: 6_000_000, t }, ME);
const episode = (n: number, e: number, t: number, positionMs = 60_000) =>
  cw.saveLocalCw(
    { ...film(n), type: "series", season: 1, episode: e, positionMs, durationMs: 600_000, t },
    ME,
  );

/** What the others are told after `act`, with everything of `before` known to them. */
async function told(before: () => void, act: () => unknown) {
  const now = Date.now();
  const book = readBook(null, now);
  before();
  look(book, lines(), now);
  const held = Object.keys(book.items).length;
  assert.ok(held > 0);
  await act();
  look(book, lines(), now + 1000);
  look(book, lines(), now + 2000);
  return Object.keys(book.items).filter((key) => book.items[key].v === null);
}
function start(more = {}) {
  for (const key of Object.keys(localStorage)) localStorage.removeItem(key);
  localStorage.clear();
  profiles(more);
  cw.clearAllLocalCw(ME);
  answer = () => {
    throw new Error("No network in this test");
  };
}

const saved = () => [1, 2].forEach((n) => watchlist.addToWatchlist(film(n)));
const watching = () => [1, 2].forEach((n) => place(n, Date.now() - 1000 * n));
const lost = "watchlist|tt1";
const over = "watch|tt1|tt1";
const own = (id: string) => lists.putList(id, { name: id, items: [] });
const twoLists = () => ["Own-1", "own-2"].forEach(own);

const BY_HAND: Array<[string, () => void, () => unknown, string]> = [
  ["watchlist: the button on a title", saved, () => watchlist.toggleWatchlist(film(1)), lost],
  ["watchlist: the watchlist page", saved, () => watchlist.removeFromWatchlist("tt1"), lost],
  ["watchlist: many at once", saved, () => watchlist.removeFromWatchlistEntry(film(1)), lost],
  [
    "watchlist: the menu of a title",
    saved,
    () => watchlist.setLocalWatchlistAcknowledged(film(1), false),
    lost,
  ],
  ["watching: one title", watching, () => cw.clearLocalCw("tt1", ME), over],
  ["watching: from the menu", watching, () => cw.clearLocalCw("tt1", { acknowledged: true }), over],
  ["watching: many at once", watching, () => cw.clearLocalCwBatch(["tt1"], ME), over],
  ["watching: a film that is finished", watching, () => place(1, Date.now(), 5_990_000), over],
  [
    "watching: the next episode in its place",
    () => episode(1, 1, Date.now() - 1000),
    () => episode(1, 2, Date.now()),
    "watch|tt1|tt1:1:1",
  ],
  ["lists: a list that is deleted", twoLists, () => lists.deleteList("Own-1"), "list|own-1"],
  [
    "lists: a list that is deleted from the list page",
    twoLists,
    () => {
      const result = lists.deleteListWithResult("Own-1", { activeId: ME, settingsLinked: true });
      assert.equal(result.status, "removed", JSON.stringify(result));
    },
    "list|own-1",
  ],
];
for (const [name, before, act, key] of BY_HAND)
  test(`told: ${name}`, async () => {
    start();
    assert.deepEqual(await told(before, act), [key]);
  });

test("told: everything in a long watchlist taken off by hand", async () => {
  start();
  const all = Array.from({ length: 300 }, (_, n) => n + 1);
  const gone = await told(
    () => all.forEach((n) => watchlist.addToWatchlist(film(n))),
    () => all.forEach((n) => watchlist.removeFromWatchlist(`tt${n}`)),
  );
  assert.equal(gone.length, 300);
});

test("told with the moment it was done, so what another device did later stays", async () => {
  start();
  const now = Date.now();
  const book = readBook(null, now);
  saved();
  look(book, lines(), now);
  watchlist.removeFromWatchlist("tt1");
  look(book, lines(), now + 3_600_000);
  assert.ok(book.items[lost].at < now + 60_000);
});

test("a note without the removal it is about doesn't count, and one is made before the other", async () => {
  start();
  const { noteTakenOff, takenOffIn } = await import("../src/lib/taken-off");
  const store = watchlist.watchlistStore();
  const stay = await told(saved, () => noteTakenOff(store, ["tt1"]));
  assert.deepEqual(stay, []);
  assert.deepEqual(takenOffIn(store), {});
  // Closed right after the removal: the notes are read from storage at the next start.
  const real = localStorage.setItem.bind(localStorage);
  const order: string[] = [];
  localStorage.setItem = (key: string, value: string) => {
    order.push(key);
    real(key, value);
  };
  watchlist.removeFromWatchlist("tt1");
  localStorage.setItem = real;
  const [note, list] = [order.findIndex((key) => key.includes("takenoff")), order.indexOf(store)];
  assert.ok(note >= 0 && note < list, order.join());
});

test("notes belong to one profile and grow no further than the sync needs", async () => {
  start();
  const { noteTakenOff, takenOffIn } = await import("../src/lib/taken-off");
  const store = watchlist.watchlistStore();
  noteTakenOff(store, ["old"], Date.now() - 91 * 86_400_000);
  noteTakenOff(
    store,
    Array.from({ length: 3000 }, (_, n) => `tt${n}`),
  );
  assert.equal(Object.keys(takenOffIn(store)).length, 2000);
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "p2", profiles: [{ id: ME, isPrimary: true }, { id: "p2" }] }),
  );
  assert.deepEqual(takenOffIn(watchlist.watchlistStore()), {});
});

const NOBODYS: Array<[string, () => void, () => unknown]> = [
  [
    "a finished film told by an account",
    watching,
    () =>
      cw.saveLocalCwBatch(
        [{ ...film(1), positionMs: 5_990_000, durationMs: 6_000_000, t: Date.now() }],
        ME,
      ),
  ],
  [
    "a next episode an account no longer has",
    () => (episode(1, 3, Date.now() - 1000, 0), place(2, 1)),
    () => cw.clearLocalCwEpisode("tt1", 1, 3, ME),
  ],
  [
    "a place that newer ones push out of a full list",
    () => Array.from({ length: cw.LOCAL_CW_MAX }, (_, n) => place(n + 1, n + 1)),
    () => place(500, Date.now()),
  ],
  ["an account that leaves", watching, () => cw.clearAllLocalCw(ME)],
  [
    "stores that are no longer there",
    () => (saved(), twoLists()),
    () => {
      localStorage.removeItem(watchlist.watchlistStore());
      localStorage.removeItem(lists.sharedLists.store());
    },
  ],
  [
    "a damaged store",
    saved,
    () => localStorage.setItem(watchlist.watchlistStore(), '[{"id":"tt1"'),
  ],
  [
    "a store with less in it than before",
    saved,
    () => localStorage.setItem(watchlist.watchlistStore(), '[{"id":"tt2","name":"Film 2"}]'),
  ],
  [
    "another percentage for finished",
    () => place(1, Date.now(), 4_000_000),
    () => {
      const settings = { nonAnimeWatchedThreshold: 50, animeWatchedThreshold: 50 };
      localStorage.setItem("harbor.settings", JSON.stringify(settings));
    },
  ],
  [
    "taken off, put on again, and then an account that leaves",
    saved,
    () => {
      watchlist.removeFromWatchlist("tt1");
      watchlist.addToWatchlist(film(1));
      localStorage.removeItem(watchlist.watchlistStore());
    },
  ],
];
for (const [name, before, act] of NOBODYS)
  test(`not told: ${name}`, async () => {
    start();
    assert.deepEqual(await told(before, act), []);
  });

test("lists that are missing come back from what was last synced, but not after a sign-out", async () => {
  const { noteAccountCleared } = await import("../src/lib/tv-link/cleared");
  for (const signedOut of [false, true]) {
    start();
    const now = Date.now();
    const book = readBook(null, now);
    saved();
    watching();
    twoLists();
    look(book, lines(), now);
    const kept = readBook(JSON.stringify(book), now);
    if (signedOut) noteAccountCleared(ME);
    for (const key of [watchlist.watchlistStore(), cw.localCwStore(undefined, ME)])
      localStorage.removeItem(key);
    localStorage.removeItem(lists.sharedLists.store());
    window.dispatchEvent(new Event("harbor:active-profile-changed"));
    cw.forgetLocalCw();
    look(kept, lines(), now + 1000);
    assert.deepEqual(
      Object.keys(kept.items).filter((key) => kept.items[key].v === null),
      [],
    );
    assert.equal(watchlist.readLocalEntries().length, signedOut ? 0 : 2);
    assert.equal(cw.listLocalCw(undefined, ME).length, signedOut ? 0 : 2);
    assert.equal(lists.readLists().length, 2);
  }
});

const NUVIO = {
  session: { access_token: "made-up", refresh_token: "made-up", user: { id: "u1" } },
  profiles: [],
  activeProfileIndex: 1,
  lastSyncedAt: null,
};
const entry = (n: number) => ({
  content_id: `tt${n}`,
  content_type: "movie",
  name: `Film ${n}`,
  added_at: n,
});
function onNuvio() {
  start();
  localStorage.setItem("harbor.account-provider", "nuvio");
  saveNuvioState(NUVIO as never);
  window.dispatchEvent(new Event("harbor:nuvio-state-changed"));
}
test("the library of a Nuvio account", async () => {
  onNuvio();
  const fill = () => nuvio.writeCachedNuvioLibrary(1, [entry(1), entry(2)] as never);
  assert.deepEqual(await told(fill, () => nuvio.removeNuvioLibraryItem(1, "tt1", "movie")), [lost]);
  onNuvio();
  assert.deepEqual(await told(fill, () => nuvio.writeCachedNuvioLibrary(1, [])), []);
  onNuvio();
  nuvio.writeNuvioCursor(1, 5);
  answer = () => [{ event_id: 6, operation: "DELETE", content_id: "tt1", content_type: "movie" }];
  assert.deepEqual(await told(fill, () => nuvio.pullNuvioLibraryDelta(1)), []);
  assert.deepEqual(
    nuvio.readCachedNuvioLibrary(1).map(({ content_id }) => content_id),
    ["tt2"],
  );
});

test("what another app took out of a Nuvio library isn't put back into it", async () => {
  onNuvio();
  await told(
    () => nuvio.writeCachedNuvioLibrary(1, [entry(1), entry(2)] as never),
    () => nuvio.writeCachedNuvioLibrary(1, []),
  );
  assert.deepEqual(nuvio.readCachedNuvioLibrary(1), []);
});

test("keeping the library with Nuvio for a while makes nothing here newer", async () => {
  const { merge } = await import("../src/lib/tv-link/sync");
  for (const heard of ["there", "back"]) {
    start();
    const now = Date.now();
    const book = readBook(null, now);
    saved();
    own("own-1");
    look(book, lines(), now);
    const before = structuredClone(book.items);
    localStorage.setItem("harbor.account-provider", "nuvio");
    localStorage.setItem("harbor.nuvio.state.v1", JSON.stringify(NUVIO));
    nuvio.writeCachedNuvioLibrary(1, [{ ...entry(3), added_at: now - 500 }] as never);
    look(book, lines(), now + 1000);
    assert.equal(book.items["watchlist|tt3"].at, now - 500);
    const elsewhere = { [lost]: { at: now + 2000, v: null } };
    if (heard === "there") merge(book, lines(), elsewhere, now + 3000);
    const again = readBook(JSON.stringify(book), now);
    localStorage.setItem("harbor.account-provider", "stremio");
    localStorage.removeItem("harbor.nuvio.state.v1");
    look(again, lines(), now + 4000);
    if (heard === "back") merge(again, lines(), elsewhere, now + 5000);
    assert.deepEqual(again.items[lost], elsewhere[lost], heard);
    assert.deepEqual(again.items["watchlist|tt2"], before["watchlist|tt2"]);
    assert.deepEqual(again.items["list|own-1"], before["list|own-1"]);
    assert.deepEqual(
      watchlist.readLocalEntries().map(({ id }) => id),
      ["tt2"],
    );
    // By hand afterwards is an act of that moment.
    watchlist.addToWatchlist(film(1));
    look(again, lines(), now + 6000);
    assert.equal(again.items[lost].at, now + 6000);
  }
});

test("a store that holds nothing useful is given back what it had", () => {
  for (const text of ["null", "[]", '"x"', "7"]) {
    start();
    const now = Date.now();
    const book = readBook(null, now);
    watching();
    look(book, lines(), now);
    localStorage.setItem(cw.localCwStore(undefined, ME), text);
    cw.forgetLocalCw();
    look(book, lines(), now + 1000);
    assert.equal(cw.listLocalCw(undefined, ME).length, 2, text);
    assert.ok(book.items[over].v, text);
  }
});

test("the app hands these notes to its sync", () => {
  const file = new URL("../src/views/big-picture/phone/use-link-sync.ts", import.meta.url);
  assert.match(readFileSync(file, "utf8"), /takenOff: takenOffHere\(live\.pid\)/);
});
