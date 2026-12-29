import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import type { BackupSectionKey } from "../src/lib/backup.ts";

const { applyBackup, backupKeyCount, buildBackup, parseBackup } =
  await import("../src/lib/backup.ts");
const { addToWatchlist, readLocalEntries, removeFromWatchlist } =
  await import("../src/lib/watchlist.ts");
const { clearLocalCw, forgetLocalCw, listLocalCw, saveLocalCw } =
  await import("../src/lib/local-cw.ts");
const lists = await import("../src/lib/custom-lists.ts");
const { createCollection, deleteCollection, readCollections, resetCollectionsSessionCache } =
  await import("../src/lib/collections.ts");
const favorites = await import("../src/lib/media-favorites.tsx");
const { readRatings, removeRatingLocal, setRatingLocal } =
  await import("../src/lib/ratings/store.ts");
const manual = await import("../src/lib/manual-watched.ts");
const films = await import("../src/lib/movie-watched.ts");
const { clearPlayback, playbackEntries, savePlayback } =
  await import("../src/lib/playback-history.ts");
const { listMangaProgress, recordMangaProgress, removeMangaProgressEntry } =
  await import("../src/lib/manga-progress.ts");
const { addMangaBookmark, listMangaBookmarks, removeMangaBookmark } =
  await import("../src/lib/manga-bookmarks.ts");
const { forgetSearches, rememberSearch } = await import("../src/lib/search-recent.ts");
const books = await import("../src/lib/ebook/library.ts");
const { freeLibraryId } = await import("../src/lib/ebook/sources.ts");
const { noteNewPeople, startOwnLists } = await import("../src/lib/own-lists.ts");

// BUG 626: somebody here with nothing in a file of some parts got what was another person's, who
// isn't here. Each kind of thing that is kept per person, saved, cleared and read by the app itself.
const [ANNA, BEN, CLEO, DAN] = ["p_a1_b2", "p_c3_d4", "p_e5_f6", "p_g7_h8"];
/** With settings of their own, which gives them their own lists, collections and ratings as well. */
const people = (open: string, ids: string[]) => {
  const profiles = ids.map((id, i) => ({
    id,
    name: id,
    isPrimary: i === 0,
    createdAt: 1,
    settingsLinked: false,
  }));
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: open, profiles }));
  resetCollectionsSessionCache();
  manual.resetManualWatchedCache();
  films.resetMovieWatchedCache();
  forgetLocalCw();
  window.dispatchEvent(new Event("harbor:active-profile-changed"));
};
type Kind = {
  part: BackupSectionKey;
  save: (id: string, who: string) => unknown;
  clear: (id: string, who: string) => unknown;
  /** The ids of what `who` sees, who is open. */
  seen: (who: string) => string[];
};
const IDS = ["tt0000001", "tt0000002", "tt0000003"];
const [HERS, HIS, THEIRS] = IDS;
const film = (id: string) => ({ id, type: "movie" as const, name: id });
const page = { chapterId: "c1", chapterLabel: "1", page: 2, totalPages: 9, chapterNumber: "1" };
const providerId = freeLibraryId("gutendex");
const book = (title: string) => ({
  id: `source:${encodeURIComponent(providerId)}:${title}`,
  source: "source" as const,
  providerId,
  sourceItemId: title,
  title,
  authors: ["Somebody"],
  description: "",
  genres: [],
});
const KINDS: Record<string, Kind> = {
  watchlist: {
    part: "watchlist",
    save: (id) => addToWatchlist(film(id)),
    clear: removeFromWatchlist,
    seen: () => readLocalEntries().map((one) => one.id),
  },
  places: {
    part: "watchlist",
    save: (id, who) => {
      const place = { ...film(id), positionMs: 6e5, durationMs: 6e6, t: Date.now() - 5000 };
      saveLocalCw(place, who);
    },
    clear: (id, who) => clearLocalCw(id, who),
    seen: (who) => listLocalCw(undefined, who).map((one) => one.id),
  },
  lists: {
    part: "watchlist",
    save: (id) => lists.addToList(lists.createList(id)!, film(id)),
    clear: () => lists.readLists().forEach((one) => lists.deleteList(one.id)),
    seen: () => lists.readLists().map((one) => one.name),
  },
  collections: {
    part: "watchlist",
    save: (id) => createCollection(id),
    clear: () => readCollections().forEach((one) => deleteCollection(one.id)),
    seen: () => readCollections().map((one) => one.name),
  },
  favorites: {
    part: "watchlist",
    save: (id, who) => favorites.setMediaFavorite(who, film(id), true),
    clear: (id, who) => favorites.setMediaFavorite(who, film(id), false),
    seen: (who) => IDS.filter((id) => favorites.mediaFavoriteHas(who, id)),
  },
  ratings: {
    part: "other",
    save: (itemKey) =>
      setRatingLocal({ itemKey, mediaType: "movie", score: 9, title: "x", updatedAt: 1 }),
    clear: removeRatingLocal,
    seen: () => readRatings().map((one) => one.itemKey),
  },
  "watched episodes": {
    part: "watchProgress",
    save: (id) => manual.setManualWatched(id, 1, 1, true),
    clear: (id) => manual.setManualWatched(id, 1, 1, false),
    seen: () => IDS.filter((id) => manual.isManuallyWatched(id, 1, 1)),
  },
  "watched films": {
    part: "watchProgress",
    save: (id) => films.setMovieWatchedLocal(id, true),
    clear: (id) => films.setMovieWatchedLocal(id, false),
    seen: () => IDS.filter((id) => films.isMovieWatchedLocal(id)),
  },
  history: {
    part: "watchProgress",
    save: (id) => savePlayback(id, { title: "x", infoHash: "a".repeat(40) } as never),
    clear: (id) => clearPlayback(id),
    seen: () => playbackEntries().map((one) => one.metaId),
  },
  manga: {
    part: "manga",
    save: (id, who) => recordMangaProgress(who, { ...page, id, title: id, updatedAt: 1e12 }),
    clear: (id, who) => removeMangaProgressEntry(who, id),
    seen: (who) => listMangaProgress(who).map((one) => one.id),
  },
  "manga bookmarks": {
    part: "manga",
    // Two made within one thousandth of a second have the same name, which no person does.
    save: (mangaId, who) => {
      const start = performance.now();
      while (performance.now() - start < 2);
      addMangaBookmark(who, { ...page, mangaId, mangaTitle: mangaId } as never);
    },
    clear: (_, who) => listMangaBookmarks(who).forEach((one) => removeMangaBookmark(who, one.id)),
    seen: (who) => listMangaBookmarks(who).map((one) => one.mangaId),
  },
  searches: {
    part: "searchHistory",
    // The app also holds the last ones of this run, of whichever device that was here.
    save: (id) => (forgetSearches(), rememberSearch(id)),
    clear: forgetSearches,
    seen: (who) => JSON.parse(localStorage.getItem(`harbor.search.recent.${who}`) ?? "[]"),
  },
  books: {
    part: "other",
    save: (id) => books.toggleEBookFavorite(book(id)),
    clear: (id) => books.toggleEBookFavorite(book(id)),
    seen: () => books.favoriteEBooks().map((one) => one.title),
  },
};

const start = (open: string, ids: string[]) => {
  localStorage.clear();
  people(open, ids);
  startOwnLists();
  noteNewPeople();
};
const read = (backup: unknown) => {
  const file = parseBackup(JSON.stringify(backup));
  assert.ok(file.ok);
  return file.backup;
};
type Annas = "missing" | "empty" | "filled";
/** Made where all of `ids` are: Anna has as much as `annas` says, and the others one thing each. */
async function fileOf(kind: Kind, annas: Annas, ids: string[], full = false) {
  start(ANNA, ids);
  if (annas !== "missing") kind.save(HERS, ANNA);
  if (annas === "empty") kind.clear(HERS, ANNA);
  assert.deepEqual(kind.seen(ANNA), annas === "filled" ? [HERS] : []);
  for (const [at, who] of ids.entries()) {
    if (at === 0) continue;
    people(who, ids);
    kind.save(IDS[at], who);
    assert.deepEqual(kind.seen(who), [IDS[at]], "it is saved");
  }
  const file = read(full ? await buildBackup() : await buildBackup([kind.part]));
  const held = Object.keys(file.data).filter((key) => key.includes(BEN));
  assert.ok(held.length > 0, "it is in the file under Ben's name");
  return file;
}
const seenBy = (kind: Kind, who: string) => {
  const { profiles } = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
  people(
    who,
    profiles.map((one: { id: string }) => one.id),
  );
  return kind.seen(who);
};

for (const [name, kind] of Object.entries(KINDS)) {
  for (const annas of ["missing", "empty", "filled"] as const)
    for (const ids of [
      [ANNA, BEN],
      [ANNA, BEN, CLEO],
    ])
      test(`${name}: Anna's part ${annas}, ${ids.length} people in the file, only she is here`, async () => {
        const file = await fileOf(kind, annas, ids);
        start(ANNA, [ANNA]);
        const theirs = Object.keys(file.data).filter((key) => !/\bp_(c3_d4|e5_f6)\b/.test(key));
        assert.ok(backupKeyCount(file) <= theirs.length, "only hers is counted");
        await applyBackup(file);
        assert.deepEqual(kind.seen(ANNA), annas === "filled" ? [HERS] : []);
        // What she has here stays.
        start(ANNA, [ANNA]);
        kind.save(THEIRS, ANNA);
        await applyBackup(file);
        const now = seenBy(kind, ANNA).sort();
        assert.deepEqual(now, annas === "filled" ? [HERS, THEIRS] : [THEIRS]);
      });

  test(`${name}: everybody of the file is here, and gets their own`, async () => {
    for (const annas of ["missing", "empty", "filled"] as const) {
      const file = await fileOf(kind, annas, [ANNA, BEN]);
      start(BEN, [ANNA, BEN]);
      await applyBackup(file);
      assert.deepEqual(seenBy(kind, BEN), [HIS]);
      assert.deepEqual(seenBy(kind, ANNA), annas === "filled" ? [HERS] : []);
    }
  });

  test(`${name}: one person's file goes to the only one here, as before`, async () => {
    start(BEN, [BEN]);
    kind.save(HIS, BEN);
    const file = read(await buildBackup([kind.part]));
    start(DAN, [DAN]);
    await applyBackup(file);
    assert.deepEqual(kind.seen(DAN), [HIS]);
  });

  test(`${name}: a full backup brings everybody and everything back, as before`, async () => {
    for (const annas of ["missing", "empty", "filled"] as const) {
      const file = await fileOf(kind, annas, [ANNA, BEN, CLEO], true);
      for (const here of [ANNA, DAN]) {
        start(here, [here]);
        await applyBackup(file);
        assert.deepEqual(seenBy(kind, BEN), [HIS]);
        assert.deepEqual(seenBy(kind, CLEO), [THEIRS]);
        assert.deepEqual(seenBy(kind, ANNA), annas === "filled" ? [HERS] : []);
      }
    }
  });
}

test("a file from before, which names nobody: an emptied list is Anna's own as well", async () => {
  const file = await fileOf(KINDS.watchlist, "empty", [ANNA, BEN]);
  delete file.people;
  delete file.who;
  start(ANNA, [ANNA]);
  await applyBackup(file);
  assert.deepEqual(readLocalEntries(), []);
});

test("the limit: a file from before without a trace of Anna is Ben's alone, and only added", async () => {
  const file = await fileOf(KINDS.watchlist, "missing", [ANNA, BEN]);
  delete file.people;
  delete file.who;
  start(ANNA, [ANNA]);
  addToWatchlist(film(THEIRS));
  await applyBackup(file);
  assert.deepEqual(KINDS.watchlist.seen(ANNA).sort(), [HIS, THEIRS]);
});
