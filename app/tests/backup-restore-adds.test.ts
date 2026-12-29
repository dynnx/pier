import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup");
const { clearLocalCw, clearAllLocalCw, forgetLocalCw, saveLocalCw } =
  await import("../src/lib/local-cw");
const { addToWatchlist, placeSyncedWatchlist, readLocalEntries, removeFromWatchlist } =
  await import("../src/lib/watchlist");
const { putList, readLists } = await import("../src/lib/custom-lists");
const manual = await import("../src/lib/manual-watched");
const films = await import("../src/lib/movie-watched");
const { canonical, look, merge, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { CLEARED_KEY, noteAccountCleared } = await import("../src/lib/tv-link/cleared");
const { joins } = await import("../src/lib/backup-join");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");
const { watchedShelf } = await import("../src/lib/tv-link/watched-store");
type SyncStores = Parameters<typeof syncLines>[0];
type SyncItems = import("../src/lib/tv-link/sync").SyncItems;
type Entry = Parameters<typeof saveLocalCw>[0];
type Lists = ReturnType<typeof readLists>;

const ME = "p1";
const BOOK = `harbor.tvlink.sync.v1.${ME}`;
const SHOW = "tt0903747";
const film = (n: number) => ({ id: `tt000000${n}`, type: "movie" as const, name: `Film ${n}` });
/** As after the reload that follows a restore: from storage, not from memory. */
const stored = () =>
  Object.values(
    JSON.parse(localStorage.getItem(`harbor.localcw.v1.${ME}`) ?? "{}") as Record<string, Entry>,
  ) as Array<Entry & { t: number }>;
const lines = () =>
  syncLines({
    watchlist: readLocalEntries,
    setWatchlist: placeSyncedWatchlist,
    watching: stored,
    saveWatching: (entry) => saveLocalCw(entry, ME),
    clearWatching: (id) => clearLocalCw(id, ME),
    playing: () => null,
    takenOff: takenOffHere(() => ME),
    lists: readLists,
    putList,
  } as Partial<SyncStores> as SyncStores).filter(({ key }) =>
    ["watch|", "watchlist|", "list|"].includes(key),
  );
const place = (n: number, seconds: number, t: number) =>
  saveLocalCw({ ...film(n), positionMs: seconds * 1000, durationMs: 6_000_000, t }, ME);
const list = (id: string, ...ns: number[]) =>
  putList(id, {
    name: id,
    items: ns.map((n) => ({ ...film(n), addedAt: 1 })) as Lists[number]["items"],
  });
const titles = (value: unknown) =>
  (value as { items: Array<{ id: string }> } | null)?.items.map(({ id }) => id).sort();

/** One look the way the app does it: the book comes from storage and goes back there. */
function round(now: number) {
  const book = readBook(localStorage.getItem(BOOK), now);
  look(book, lines(), now);
  localStorage.setItem(BOOK, JSON.stringify(book));
  return book;
}
function start() {
  localStorage.clear();
  clearAllLocalCw(ME);
  manual.resetManualWatchedCache();
  films.resetMovieWatchedCache();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ME, profiles: [{ id: ME, name: "Me", isPrimary: true }] }),
  );
}
type Kind = "some parts" | "everything" | "no list of parts" | "from before syncing";
const KINDS: Kind[] = ["some parts", "everything", "no list of parts", "from before syncing"];
async function save(kind: Kind) {
  const made = await buildBackup(
    kind === "some parts" ? ["watchlist", "watchProgress"] : undefined,
  );
  if (kind === "from before syncing") delete made.data[BOOK];
  if (kind === "no list of parts") delete made.sections;
  return JSON.stringify(made);
}
async function restore(text: string) {
  const file = parseBackup(text);
  assert.ok(file.ok);
  await applyBackup(file.backup);
  manual.resetManualWatchedCache();
  films.resetMovieWatchedCache();
}
const gone = (items: SyncItems) => Object.keys(items).filter((key) => items[key].v === null);

for (const kind of KINDS) {
  test(`${kind}: what came after the backup stays here and on the others`, async () => {
    start();
    const t = Date.now();
    round(t - 9000);
    addToWatchlist(film(1));
    place(1, 600, t - 8000);
    list("own", 1);
    round(t - 8000);
    const text = await save(kind);
    addToWatchlist(film(2));
    place(2, 600, t - 5000);
    place(1, 3000, t - 5000);
    list("own", 1, 2);
    const before = round(t - 5000);
    const other = structuredClone(before);

    await restore(text);
    const here = round(t);
    assert.deepEqual(gone(here.items), []);
    merge(other, [], here.items, t + 1);
    assert.deepEqual(gone(other.items), []);
    assert.equal(
      (other.items["watch|tt0000001|tt0000001"].v as { position: number }).position,
      3000,
    );
    assert.equal(other.items["watch|tt0000001|tt0000001"].at, t - 5000, "with its own time");
    assert.deepEqual(titles(other.items["list|own"].v), ["tt0000001", "tt0000002"]);
    assert.deepEqual(
      readLocalEntries()
        .map(({ id }) => id)
        .sort(),
      ["tt0000001", "tt0000002"],
    );
    assert.deepEqual(
      stored()
        .map(({ id }) => id)
        .sort(),
      ["tt0000001", "tt0000002"],
    );
    assert.deepEqual(titles(readLists()[0]), ["tt0000001", "tt0000002"]);
  });

  test(`${kind}: what was taken off since comes back here and on the others`, async () => {
    start();
    const t = Date.now();
    round(t - 9000);
    addToWatchlist(film(1));
    place(1, 600, t - 8000);
    list("own", 1, 2);
    list("gone", 1);
    round(t - 8000);
    const text = await save(kind);
    removeFromWatchlist(film(1).id);
    clearLocalCw(film(1).id, ME);
    list("own", 2);
    putList("gone", null);
    const other = structuredClone(round(t - 5000));
    assert.equal(gone(other.items).length, 3);

    await restore(text);
    merge(other, [], round(t).items, t + 1);
    assert.deepEqual(gone(other.items), []);
    assert.deepEqual(titles(other.items["list|own"].v), ["tt0000001", "tt0000002"]);
    const later = round(t + 2);
    assert.deepEqual(gone(later.items), []);
    assert.equal(readLocalEntries().length, 1);
    assert.equal(stored().length, 1);
  });

  test(`${kind}: an old untick is not told, and a tick from the backup is`, async () => {
    start();
    const told = (items: SyncItems) =>
      Object.fromEntries(
        Object.entries(watchedShelf.round(items, Date.now())!).flatMap(([key, { v }]) =>
          Object.entries((v as { e: Record<string, number> }).e).map(([n, at]) => [
            `${key}:${n}`,
            at > 0,
          ]),
        ),
      );
    // 1 stays as it is, 2 was unticked and is ticked again, 3 and the film are unticked later.
    manual.setManualWatchedMany(
      SHOW,
      [1, 2, 3].map((episode) => ({ season: 1, episode })),
      true,
    );
    films.setMovieWatchedLocal(film(1).id, true);
    manual.setManualWatched(SHOW, 1, 2, false);
    told({});
    const text = await save(kind);
    await new Promise((done) => setTimeout(done, 5));
    manual.setManualWatched(SHOW, 1, 2, true);
    manual.setManualWatched(SHOW, 1, 3, false);
    films.setMovieWatchedLocal(film(1).id, false);
    const all = Date.now();
    const known = told({});
    assert.equal(known[`seen|${SHOW}|1:2`], true);
    assert.equal(known[`seen|${SHOW}|1:3`], false);

    await restore(text);
    const now = told({});
    assert.deepEqual(now, {
      [`seen|${SHOW}|1:1`]: true,
      [`seen|${SHOW}|1:2`]: true,
      [`seen|${SHOW}|1:3`]: true,
      [`seen|${film(1).id}:0`]: true,
    });
    for (const n of [1, 2, 3]) assert.equal(manual.isManuallyWatched(SHOW, 1, n), true);
    assert.equal(films.isMovieWatchedLocal(film(1).id), true);
    assert.ok(all > 0);
  });
}

/** A backup, a sign-out that empties this device, and then what `others` did elsewhere. */
async function restoredAfterSignOut(t: number, before: () => void) {
  start();
  addToWatchlist(film(1));
  place(1, 600, t - 9000);
  round(t - 8500);
  const text = await save("some parts");
  before();
  const known = structuredClone(round(t - 8000));
  noteAccountCleared(ME, ME);
  for (const store of ["watchlist", "localcw"]) localStorage.removeItem(`harbor.${store}.v1.${ME}`);
  forgetLocalCw();
  assert.deepEqual(gone(round(t - 7000).items), []);
  return { text, other: known };
}
const PLACE = "watch|tt0000001|tt0000001";
const position = (items: SyncItems, key = PLACE) =>
  (items[key]?.v as { position?: number })?.position;
/** One round with the file the others have written, for both sides. */
function meet(here: Book, other: Book, now: number) {
  const news = structuredClone(here.items);
  merge(here, lines(), structuredClone(other.items), now);
  localStorage.setItem(BOOK, JSON.stringify(here));
  merge(other, [], news, now);
  merge(other, [], structuredClone(readBook(localStorage.getItem(BOOK), now).items), now);
}

test("after a sign-out: what another device took off comes back now, learned before or after", async () => {
  for (const learned of ["before", "after"]) {
    const t = Date.now();
    const { text, other } = await restoredAfterSignOut(t, () => {});
    const keys = ["watchlist|tt0000001", PLACE];
    for (const key of keys) other.items[key] = { at: t - 5000, v: null };
    if (learned === "before") {
      const book = round(t - 4000);
      merge(book, lines(), structuredClone(other.items), t - 4000);
      localStorage.setItem(BOOK, JSON.stringify(book));
    }
    await restore(text);
    meet(round(t), other, t + 1);
    for (const key of keys)
      assert.deepEqual([other.items[key].at, !!other.items[key].v], [t, true], `${learned} ${key}`);
    assert.equal(stored().length, 1);
    assert.deepEqual(gone(round(t + 5).items), []);
  }
});

test("after a sign-out: a place from the backup keeps its time, so a newer one elsewhere wins", async () => {
  const t = Date.now();
  // Known here before the sign-out.
  let { text, other } = await restoredAfterSignOut(t, () => place(1, 3000, t - 8200));
  await restore(text);
  meet(round(t), other, t + 1);
  assert.deepEqual([position(other.items), other.items[PLACE].at], [3000, t - 8200]);
  assert.equal(stored()[0].positionMs, 3000_000);

  // Watched on elsewhere while this device was signed out.
  ({ text, other } = await restoredAfterSignOut(t, () => {}));
  other.items[PLACE] = {
    at: t - 5000,
    v: { ...(other.items[PLACE].v as object), position: 2400 },
  };
  await restore(text);
  const here = round(t);
  assert.equal(here.items[PLACE].at, t - 9000, "its own time");
  meet(here, other, t + 1);
  assert.equal(position(other.items), 2400);
  assert.equal(stored()[0].positionMs, 2400_000);
});

test("after a sign-out: a later episode elsewhere is a newer place, not a removal", async () => {
  const first = "watch|tt0000009|tt0000009:1:1";
  const second = "watch|tt0000009|tt0000009:1:2";
  for (const learned of ["before the sign-out", "after the restore"]) {
    start();
    const t = Date.now();
    const at = (episode: number, when: number) =>
      saveLocalCw(
        {
          ...film(9),
          type: "series",
          season: 1,
          episode,
          positionMs: 600_000,
          durationMs: 6_000_000,
          t: when,
        },
        ME,
      );
    at(1, t - 9000);
    const old = structuredClone(round(t - 8500));
    const text = await save("some parts");
    if (learned === "before the sign-out") at(2, t - 8200);
    const other = structuredClone(round(t - 8000));
    if (learned === "after the restore") {
      other.items[second] = { at: t - 5000, v: old.items[first].v };
      other.items[first] = { at: t - 5000, v: null };
    }
    noteAccountCleared(ME, ME);
    localStorage.removeItem(`harbor.localcw.v1.${ME}`);
    forgetLocalCw();
    round(t - 7000);
    await restore(text);
    meet(round(t), other, t + 1);
    assert.equal(other.items[first].v, null, learned);
    assert.ok(other.items[second].v, learned);
    assert.deepEqual(
      stored().map(({ episode }) => episode),
      [2],
      learned,
    );
  }
});

test("after a restore, taking it off by hand elsewhere or here still counts", async () => {
  const t = Date.now();
  const { text, other } = await restoredAfterSignOut(t, () => {});
  await restore(text);
  meet(round(t), other, t + 1);
  other.items[PLACE] = { at: t + 500, v: null };
  meet(round(t + 600), other, t + 600);
  assert.equal(other.items[PLACE].v, null);
  assert.equal(stored().length, 0);
});

test("a list on both sides keeps the titles of both, whichever of the two has a time", async () => {
  const KEY = "harbor.collections.v1";
  const made = (name: string, updatedAt: number | undefined, ...ids: string[]) =>
    JSON.stringify([{ id: "c", name, updatedAt, items: ids.map((id) => ({ id })) }]);
  for (const [file, own, name, order] of [
    [undefined, undefined, "Here", ["b", "c", "a"]],
    [undefined, 5, "Here", ["b", "c", "a"]],
    [5, undefined, "File", ["a", "b", "c"]],
    [5, 9, "Here", ["b", "c", "a"]],
    [9, 5, "File", ["a", "b", "c"]],
  ] as const) {
    start();
    localStorage.setItem(KEY, made("File", file, "a", "b"));
    const text = JSON.stringify(await buildBackup());
    localStorage.setItem(KEY, made("Here", own, "b", "c"));
    await restore(text);
    const [list] = JSON.parse(localStorage.getItem(KEY)!);
    assert.deepEqual([list.name, list.items.map(({ id }: { id: string }) => id)], [name, order]);
  }
});

test("says which keys are joined, and which are replaced", () => {
  const joined = [
    `harbor.localcw.v1.${ME}`,
    `harbor.customlists.${ME}`,
    `harbor.manualwatched.v1.${ME}`,
    `harbor.manualunwatched.at.v1.${ME}`,
    `harbor.moviewatched.marks.v1.${ME}`,
    "harbor.ebook.changes.v1",
    "harbor.ebook.progress.v1.book.2",
    "harbor.nuvio.library.acc.slot.1",
    `harbor.installed-addons.${ME}`,
    "harbor.library.local.v1",
  ];
  const replaced = [
    "harbor.settings",
    "harbor.profiles.v1",
    "harbor.nuvio.state.v1",
    "harbor.nuvio.sync_client_id",
    "harbor.customlists.migrated",
  ];
  assert.deepEqual(
    joined.filter((key) => !joins(key)),
    [],
  );
  assert.deepEqual(replaced.filter(joins), []);
});

test("a restore that stops before it writes leaves no note", async () => {
  start();
  const file = parseBackup(await save("some parts"));
  assert.ok(file.ok);
  const before = localStorage.getItem(CLEARED_KEY);
  const broken = Object.defineProperty({ ...file.backup }, "data", {
    get() {
      throw new Error("nobody here");
    },
  });
  await assert.rejects(applyBackup(broken), /nobody here/);
  assert.equal(localStorage.getItem(CLEARED_KEY), before);
});

test("a score and a collection: the newer one stays, one that was taken off comes back", async () => {
  start();
  const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
  const get = (key: string) => JSON.parse(localStorage.getItem(key)!);
  const score = (itemKey: string, n: number, updatedAt: number) => ({
    [itemKey]: { itemKey, score: n, mediaType: "movie", title: itemKey, updatedAt },
  });
  const shelf = (id: string, updatedAt: number, ...ns: number[]) => ({
    id,
    name: id,
    items: ns.map(film),
    createdAt: 1,
    updatedAt,
  });
  put("harbor.ratings.v1", { ...score("a", 3, 100), ...score("b", 5, 100) });
  put("harbor.collections.v1", [shelf("one", 100, 1), shelf("two", 100, 1)]);
  const text = await save("everything");
  put("harbor.ratings.v1", { ...score("a", 9, 200), ...score("c", 7, 200) });
  put("harbor.collections.v1", [shelf("one", 200, 2)]);
  const now = Date.now();
  await restore(text);
  const ratings = get("harbor.ratings.v1");
  assert.deepEqual([ratings.a.score, ratings.a.updatedAt, ratings.c.score], [9, 200, 7]);
  assert.equal(ratings.b.score, 5);
  assert.ok(ratings.b.updatedAt >= now, "coming back is something of now");
  const [one, two] = get("harbor.collections.v1");
  assert.deepEqual(titles(one), ["tt0000001", "tt0000002"]);
  assert.equal(two.id, "two");
  assert.ok(one.updatedAt >= now && two.updatedAt >= now);
});

test("a key the backup lacks is not taken off elsewhere, and comes from there again", async () => {
  start();
  const { noteRestored } = await import("../src/lib/tv-link/cleared");
  let keys: Record<string, string> = { "key|tmdb": "made-up-key" };
  const line: ReturnType<typeof lines>[number] = {
    key: "key|",
    read: () => keys,
    load: (name) => keys[name],
    write: (changes) => {
      keys = Object.fromEntries(Object.entries(changes).map(([name, v]) => [name, String(v)]));
    },
  };
  const now = Date.now();
  const book = readBook(null, now);
  look(book, [line], now);
  const other = structuredClone(book.items);
  keys = {};
  noteRestored();
  look(book, [line], now + 1);
  assert.deepEqual(gone(book.items), []);
  merge(book, [line], { "key|tmdb": { at: other["key|tmdb"].at, v: "made-up-key" } }, now + 2);
  assert.equal(canonical(keys), canonical({ "key|tmdb": "made-up-key" }));
  keys = {};
  look(book, [line], now + 3);
  assert.deepEqual(gone(book.items), ["key|tmdb"], "taken off by hand it still is");
});

test("an old file, without a list of its parts, leaves alone what it doesn't have", async () => {
  start();
  addToWatchlist(film(1));
  const old = JSON.parse(await save("no list of parts")) as { data: Record<string, string> };
  const own = {
    [`harbor.favorites.v1.${ME}`]: JSON.stringify([film(7)]),
    [`harbor.watchlist.other`]: JSON.stringify([film(8)]),
    "harbor.discover.v1": '{"mine":true}',
    // A sign-in, which is kept here when there is no desktop app around.
    "harbor.trakt.session.v1.made-up": "own",
  };
  for (const key of Object.keys(own)) delete old.data[key];
  for (const [key, text] of Object.entries(own)) localStorage.setItem(key, text);
  list("own", 2);
  await restore(JSON.stringify(old));
  for (const [key, text] of Object.entries(own)) assert.equal(localStorage.getItem(key), text, key);
  assert.equal(readLists().length, 1);
});

test("how far somebody is in a book stays, and a mark that is only in the file comes back", async () => {
  const { getEBookTracking, saveEBookTracking } = await import("../src/lib/ebook/tracking");
  const mark = (n: number, progress: number, anilistId?: number) =>
    saveEBookTracking({ id: `anilist:${n}`, anilistId } as never, { status: "CURRENT", progress });
  for (const kind of KINDS) {
    start();
    await mark(1, 5);
    await mark(2, 3, 2);
    assert.equal(getEBookTracking("anilist:2").sync, "pending");
    const file = await save(kind);
    start();
    await mark(1, 9);
    await mark(3, 2);
    await restore(file);
    assert.equal(getEBookTracking("anilist:1").progress, 9, `${kind}: the newer place stays`);
    assert.equal(getEBookTracking("anilist:3").progress, 2, `${kind}: a mark made since stays`);
    if (kind === "some parts") continue;
    assert.equal(getEBookTracking("anilist:2").progress, 3, `${kind}: it comes back`);
    assert.equal(getEBookTracking("anilist:2").sync, "local", "AniList may have a newer one");
  }
});
