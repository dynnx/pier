// One manga is one card in Continue Reading, also when only one of its copies is known to be the
// AniList title (BUG 992). The places themselves stay as they are saved.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { AnilistMediaEntry } from "../src/lib/anilist/types.ts";
import type { MangaProgressEntry } from "../src/lib/manga-progress.ts";

/** Every device has a storage of its own; `on` says which one is being used. */
let stored = new Map<string, string>();
Object.assign(globalThis, {
  document: { addEventListener() {}, documentElement: {}, visibilityState: "visible" },
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
    key: (i: number) => [...stored.keys()][i] ?? null,
    get length() {
      return stored.size;
    },
  },
});

const { anilistReading, knownTitles, mergeReading, takeOffRow } =
  await import("../src/lib/manga/anilist-reading.ts");
const { continueReading, linkListing, linkedListing, placesFor } =
  await import("../src/lib/manga/reading-links.ts");
const {
  dropMangaProgress,
  listMangaProgress,
  listReadMangaChapters,
  placeMangaProgress,
  recordMangaChapterRead,
  recordMangaProgress,
  removeMangaProgressEntry,
} = await import("../src/lib/manga-progress.ts");
const { mergeLibrary } = await import("../src/lib/cloud/library.ts");
const { parseFile, withNews, writeFile } = await import("../src/lib/cloud/document.ts");
const { noteChanges, removalKeys } = await import("../src/lib/tv-link/manga.ts");
const { readRemovals, saveRemovals } = await import("../src/lib/manga/change-moment.ts");
const { comicForSure } = await import("../src/lib/manga/sources.ts");
type Shelf = Parameters<typeof mergeLibrary>[0];

const PID = "p1";
const NOW = Date.now() - 86_400_000;
const NAME = "Made Up Oni";

const place = (
  id: string,
  title: string,
  chapter: string,
  updatedAt: number,
  more: Partial<MangaProgressEntry> = {},
): MangaProgressEntry => ({
  id,
  title,
  sourceId: id.includes("::") ? id.split("::")[0] : undefined,
  chapterId: `${id}-c${chapter}`,
  chapterNumber: chapter,
  chapterLabel: `Chapter ${chapter}`,
  page: 2,
  totalPages: 20,
  updatedAt,
  ...more,
});
const listing = (id: number, title: string, altTitles: string[] = []) => ({
  key: `a:${id}`,
  id,
  title,
  altTitles,
  genres: [],
});
const onAnilist = (id: number, title: string, progress: number, romaji?: string) =>
  ({
    id: id * 10,
    status: "CURRENT",
    progress,
    score: 0,
    updatedAt: Math.round(NOW / 1000) - 50,
    media: { id, title: { english: title, romaji }, coverImage: {}, chapters: null },
  }) as unknown as AnilistMediaEntry;
const lists = (...entries: AnilistMediaEntry[]) => anilistReading([{ status: "CURRENT", entries }]);
const cards = (...args: Parameters<typeof mergeReading>) =>
  mergeReading(...args).map((item) =>
    item.kind === "local"
      ? `${item.entry.id} ${item.entry.chapterNumber}`
      : `AniList ${item.reading.listing.id} ${item.reading.progress}`,
  );
const save = (...entries: MangaProgressEntry[]) => {
  for (const entry of entries) recordMangaProgress(PID, entry);
  return listMangaProgress(PID);
};

beforeEach(() => {
  stored = new Map();
});

test("a copy known on AniList and one that isn't are one card, at the place read last", () => {
  linkListing("one::7", listing(5, NAME));
  const all = save(
    place("one::7", NAME, "151", NOW - 2000),
    place("s::x", "Between", "34", NOW - 1000),
    place("two::9", NAME, "158", NOW),
  );
  assert.deepEqual(cards(all, []), ["two::9 158", "s::x 34"]);
  // The other way round the known copy is the newer one.
  assert.deepEqual(cards(save(place("one::7", NAME, "152", NOW + 1000)), []), [
    "one::7 152",
    "s::x 34",
  ]);
});

test("the title read on the catalogue's own page joins the same title from a source", () => {
  const all = save(place("al::5", NAME, "151", NOW - 2000), place("two::9", NAME, "158", NOW));
  assert.deepEqual(cards(all, []), ["two::9 158"]);
  assert.equal(continueReading(all)[0].listing.key, "a:5");
});

test("another name of the title doesn't join, however sure it looks", () => {
  linkListing("one::7", listing(5, "Boku no Hero", ["Hero"]));
  const all = save(
    place("one::7", "Boku no Hero", "300", NOW - 9),
    place("two::9", "Hero", "4", NOW),
  );
  assert.deepEqual(cards(all, []), ["two::9 4", "one::7 300"]);
  assert.deepEqual(cards(all, lists(onAnilist(5, "Boku no Hero", 1, "Hero"))), [
    "two::9 4",
    "one::7 300",
  ]);
});

test("nothing that is saved changes, and every place and tick is still there", () => {
  linkListing("one::7", listing(5, NAME));
  recordMangaChapterRead(PID, "one::7", "c150");
  recordMangaChapterRead(PID, "two::9", "c157");
  const all = save(place("one::7", NAME, "151", NOW - 2000), place("two::9", NAME, "158", NOW));
  const before = JSON.stringify([...stored]);
  assert.equal(mergeReading(all, lists(onAnilist(5, NAME, 3))).length, 1);
  assert.equal(JSON.stringify([...stored]), before);
  assert.deepEqual(
    listMangaProgress(PID)
      .map((e) => `${e.id} ${e.chapterNumber}`)
      .sort(),
    ["one::7 151", "two::9 158"],
  );
  assert.deepEqual(listReadMangaChapters(PID, "one::7"), ["c150"]);
  assert.deepEqual(listReadMangaChapters(PID, "two::9"), ["c157"]);
});

test("different manga that share a name stay apart", () => {
  // Two AniList titles of one name: nobody can say which of them the third copy is.
  linkListing("one::1", listing(1, "Orangeade"));
  linkListing("one::2", listing(2, "Orangeade"));
  const all = save(
    place("one::1", "Orangeade", "3", NOW - 3000),
    place("one::2", "Orangeade", "9", NOW - 2000),
    place("two::3", "Orangeade", "5", NOW - 1000),
  );
  assert.deepEqual(cards(all, []), ["two::3 5", "one::2 9", "one::1 3"]);
});

test("one source with two titles of a name has two manga", () => {
  linkListing("one::1", listing(1, "Orangeade"));
  const all = save(
    place("one::1", "Orangeade", "3", NOW - 3000),
    place("one::2", "Orangeade", "9", NOW - 2000),
  );
  assert.deepEqual(cards(all, []), ["one::2 9", "one::1 3"]);
  // Also when only the link still tells of the first, whose place is on the catalogue's page.
  removeMangaProgressEntry(PID, "one::1");
  assert.deepEqual(cards(save(place("al::1", "Orangeade", "4", NOW)), []), ["al::1 4", "one::2 9"]);
});

test("one copy under its long and its short id is one card", () => {
  linkListing("one::7", listing(5, NAME));
  const all = save(
    place("one::7", NAME, "151", NOW - 2000),
    place("7", NAME, "158", NOW, { sourceId: "one" }),
    place("mangaupdates:12", NAME, "3", NOW - 9000, { sourceId: "one" }),
  );
  assert.deepEqual(cards(all, []), ["7 158"]);
});

test("a name two titles of one source share joins none of them to the known one", () => {
  const all = save(
    place("al::1", "Orangeade", "4", NOW),
    place("one::2", "Orangeade", "9", NOW - 1000),
    place("one::3", "Orangeade", "2", NOW - 2000),
  );
  assert.deepEqual(cards(all, []), ["al::1 4", "one::2 9"]);
});

test("the joined title's page finds the place under its other name again", () => {
  linkListing("one::7", listing(5, NAME));
  const all = save(
    place("one::7", "Tsukuri Oni", "151", NOW - 2000, { cover: "https://img.example/a.jpg" }),
    place("two::9", "Tsukuri Oni", "158", NOW),
  );
  const [card, ...rest] = continueReading(all);
  assert.equal(rest.length, 0);
  assert.equal(placesFor(card.listing, all)[0].id, "two::9");
  const [item] = mergeReading(all, []);
  assert.equal(item.kind === "local" && item.entry.cover, "https://img.example/a.jpg");
});

test("a second AniList title of the name on the reader's list keeps them apart", () => {
  const all = save(
    place("al::1", "Orangeade", "4", NOW),
    place("two::2", "Orangeade", "9", NOW - 9),
  );
  assert.deepEqual(cards(all, lists(onAnilist(2, "Orangeade", 0))), ["al::1 4", "two::2 9"]);
});

test("a comic never joins a manga of the same name by it", () => {
  const all = save(
    place("al::5", "Hero", "4", NOW),
    place("free-comics::Hero", "Hero", "9", NOW - 9),
  );
  const comic = (entry: MangaProgressEntry) => entry.id.startsWith("free-comics::");
  assert.deepEqual(cards(all, [], {}, comic), ["al::5 4", "free-comics::Hero 9"]);
});

test("AniList further along is one card in place of all the copies", () => {
  linkListing("one::7", listing(5, NAME));
  const all = save(place("one::7", NAME, "151", NOW - 2000), place("two::9", NAME, "158", NOW));
  assert.deepEqual(cards(all, lists(onAnilist(5, NAME, 160))), ["AniList 5 160"]);
  assert.deepEqual(cards(all, lists(onAnilist(5, NAME, 158))), ["two::9 158"]);
});

test("two copies under two names stay two cards, whatever the AniList list says", () => {
  const all = save(
    place("one::7", "Tsukuri Oni", "151", NOW - 2000),
    place("two::9", NAME, "158", NOW),
  );
  const list = lists(onAnilist(5, NAME, 4, "Tsukuri Oni"));
  assert.deepEqual(cards(all, list), ["two::9 158", "one::7 151"]);
});

test("both copies finished leave the row empty", () => {
  linkListing("one::7", listing(5, NAME));
  const all = save(
    place("one::7", NAME, "151", NOW - 2000, done),
    place("two::9", NAME, "158", NOW, done),
  );
  assert.deepEqual(cards(all, []), []);
});

test("a copy without a place doesn't hide the one that has it", () => {
  linkListing("one::7", listing(5, NAME));
  const none = {
    chapterId: "",
    chapterNumber: null,
    chapterLabel: "",
    titleStatus: "reading" as const,
  };
  const all = save(place("one::7", NAME, "151", NOW - 2000), place("two::9", NAME, "", NOW, none));
  assert.deepEqual(cards(all, []), ["one::7 151"]);
});

test("a long library stays quick and keeps every other title", () => {
  const all: MangaProgressEntry[] = [];
  for (let i = 0; i < 3000; i++) all.push(place(`one::${i}`, `Title ${i}`, "3", NOW - i));
  for (let i = 0; i < 400; i++) {
    linkListing(`one::${i}`, listing(i + 1, `Title ${i}`));
    all.push(place(`two::${i}`, `Title ${i}`, "4", NOW - 5000 - i));
  }
  const start = performance.now();
  assert.equal(continueReading(all).length, 3000);
  assert.ok(performance.now() - start < 1500);
});

/** Presses the X of a card, as the rows do. */
const pressX = (n = 0) => {
  const item = mergeReading(listMangaProgress(PID), [])[n];
  assert.equal(item.kind, "local");
  if (item.kind === "local") takeOffRow(PID, item, []);
};
const done = { completed: true, titleStatus: "completed" as const, manualTitleStatus: true };
const kept = () =>
  listMangaProgress(PID)
    .map((e) => `${e.id} ${e.chapterNumber} ${e.titleStatus ?? ""}`.trim())
    .sort();

test("the X never takes a finished copy that only the name tells of", () => {
  for (const [end, again] of [
    ["one::7", "two::9"],
    ["two::9", "one::7"],
  ]) {
    stored = new Map();
    linkListing("one::7", listing(5, NAME));
    save(place(end, NAME, "158", NOW - 2000, done), place(again, NAME, "3", NOW));
    assert.deepEqual(cards(listMangaProgress(PID), []), [`${again} 3`]);
    pressX();
    assert.deepEqual(kept(), [`${end} 158 completed`]);
    assert.deepEqual(cards(listMangaProgress(PID), []), []);
  }
  // Also when it is behind a newer place of the same AniList title: then nothing joins.
  stored = new Map();
  linkListing("one::7", listing(5, NAME));
  save(
    place("al::5", NAME, "158", NOW - 9000, done),
    place("one::7", NAME, "3", NOW - 5000),
    place("two::9", NAME, "4", NOW),
  );
  assert.deepEqual(cards(listMangaProgress(PID), []), ["two::9 4", "one::7 3"]);
  pressX();
  assert.deepEqual(kept(), ["al::5 158 completed", "one::7 3"]);
});

test("copies of one AniList title go together with the X, as in 1.6.1", () => {
  linkListing("one::7", listing(5, NAME));
  save(place("al::5", NAME, "158", NOW - 2000, done), place("one::7", NAME, "3", NOW));
  pressX();
  assert.deepEqual(kept(), []);
});

test("a finished copy never empties the row for an unfinished one of another source", () => {
  linkListing("one::7", listing(5, "Boxer"));
  const all = save(
    place("two::9", "Boxer", "80", NOW - 9000),
    place("one::7", "Boxer", "100", NOW, done),
  );
  assert.deepEqual(cards(all, []), ["two::9 80"]);
});

test("names that differ in a sign are two manga, but not in case, spaces or width", () => {
  for (const [known, other] of [
    ["किताब", "कुतुब"],
    ["ที่รัก", "ทู่รัก"],
    ["Working!!", "Working!!!"],
    ["×××HOLiC", "Holic"],
    ["Hero", "Hero²"],
  ]) {
    stored = new Map();
    linkListing("one::7", listing(5, known));
    const all = save(place("one::7", known, "30", NOW - 9000), place("two::9", other, "4", NOW));
    assert.deepEqual(cards(all, []), ["two::9 4", "one::7 30"], known);
  }
  linkListing("one::7", listing(5, "Working!!"));
  const all = save(
    place("one::7", "Working!!", "30", NOW - 9),
    place("two::9", "ＷＯＲＫＩＮＧ ！！", "4", NOW),
  );
  assert.deepEqual(cards(all, []), ["two::9 4"]);
});

test("a title of the same name that is only listed or followed keeps two cards", () => {
  linkListing("one::7", listing(5, "Hero"));
  const all = save(place("one::7", "Hero", "300", NOW - 9), place("two::9", "Hero", "4", NOW));
  const row = (others: ReturnType<typeof knownTitles>) =>
    mergeReading(all, [], {}, undefined, others).length;
  assert.equal(row([]), 1);
  const planned = [{ status: "PLANNING", entries: [onAnilist(6, "Hero", 0)] }];
  assert.equal(row(knownTitles(planned as Parameters<typeof knownTitles>[0], [])), 2);
  assert.equal(row(knownTitles([], [{ id: "al::8", title: "HERO" }])), 2);
  assert.equal(row(knownTitles([], [{ id: "two::9", title: "Hero" }])), 1);
});

test("two titles are never joined through a third", () => {
  linkListing("three::7", listing(5, "Boku no Hero", ["Hero", "Champion"]));
  const all = save(place("one::1", "Hero", "300", NOW - 9), place("two::9", "Champion", "4", NOW));
  assert.deepEqual(cards(all, []), ["two::9 4", "one::1 300"]);
});

test("a title nobody can tell to be manga or a comic stays apart", () => {
  linkListing("one::7", listing(5, "Hero"));
  const all = save(
    place("9876543210::1", "Hero", "40", NOW - 9000),
    place("one::7", "Hero", "3", NOW),
  );
  assert.deepEqual(
    cards(all, [], {}, () => false),
    ["one::7 3", "9876543210::1 40"],
  );
  const other = [place("one::7", "Hero", "3", NOW), place("two::9", "Hero", "40", NOW - 9)];
  assert.equal(cards(other, [], {}, () => false).length, 1);
  assert.equal(cards(other, [], {}, () => undefined).length, 2);
});

test("a source that is gone or not loaded says what it had only by a name", () => {
  assert.equal(comicForSure("sx-one::7", "sx-one"), false);
  assert.equal(comicForSure("al::5"), false);
  assert.equal(comicForSure("ad-en.batcave::7"), true);
  assert.equal(comicForSure("9876543210::7"), undefined);
  assert.equal(comicForSure("my-1abc-123456::7"), undefined);
  assert.equal(comicForSure("7"), undefined);
});

test("AniList between the two places leaves the further one on the row", () => {
  linkListing("one::7", listing(5, NAME));
  const all = save(place("two::9", NAME, "158", NOW - 9000), place("one::7", NAME, "151", NOW));
  assert.deepEqual(cards(all, []), ["one::7 151"]);
  assert.deepEqual(cards(all, lists(onAnilist(5, NAME, 153))), ["two::9 158"]);
  assert.deepEqual(cards(all, lists(onAnilist(5, NAME, 160))), ["AniList 5 160"]);
});

// Two computers with the lists on GitHub, by the app's own save, load and sync.

function device(sources: string[]) {
  const own = new Map<string, string>();
  const run = <T>(work: () => T): T => {
    const held = stored;
    stored = own;
    try {
      return work();
    } finally {
      stored = held;
    }
  };
  const shelf: Shelf = {
    reading: () => listMangaProgress(PID),
    saveReading: (entries) => placeMangaProgress(PID, entries),
    dropReading: (ids) => dropMangaProgress(PID, ids),
    follows: () => [],
    addFollows() {},
    dropFollows() {},
    removals: () => readRemovals(PID),
    saveRemovals: (next) => saveRemovals(PID, next),
    listing: linkedListing,
    link: linkListing,
    sources: () => new Set(sources),
  };
  return { run, shelf };
}

function github() {
  let files = { f: { rest: {}, items: {} }, r: { rest: {}, items: {} } } as Parameters<
    typeof mergeLibrary
  >[1];
  return (one: ReturnType<typeof device>, now: number) =>
    one.run(() => {
      const news = mergeLibrary(one.shelf, files, now);
      for (const list of ["f", "r"] as const) {
        const next = withNews(files[list], news[list], now, false, 6000);
        if (next) files = { ...files, [list]: parseFile(writeFile(next)) };
      }
    });
}

test("a place that comes from another computer doesn't make a second card", () => {
  const sync = github();
  const here = device(["sx-one"]);
  const there = device(["sx-two"]);
  here.run(() => save(place("sx-one::7", NAME, "151", NOW - 2000)));
  there.run(() => {
    linkListing("sx-two::9", listing(5, NAME));
    save(place("sx-two::9", NAME, "158", NOW));
  });
  for (const one of [here, there, here, there]) sync(one, NOW + 5000);
  const shown = (one: typeof here) => one.run(() => cards(listMangaProgress(PID), []));
  assert.equal(
    here.run(() => listMangaProgress(PID).length),
    2,
  );
  assert.deepEqual(shown(here), ["al::5 158"]);
  assert.equal(shown(there).length, 1);
  assert.deepEqual(shown(there), ["sx-two::9 158"]);

  // Taken off here: both copies' places go, on both computers, and stay gone. The ticks stay.
  here.run(() => {
    recordMangaChapterRead(PID, "sx-one::7", "c150");
    const before = listMangaProgress(PID);
    const [card] = continueReading(before);
    for (const { id } of card.places) removeMangaProgressEntry(PID, id);
    const names = (entries: MangaProgressEntry[]) =>
      entries.map((entry) => removalKeys(here.shelf, "r", entry.id));
    const gone = noteChanges(
      names(before),
      names(listMangaProgress(PID)),
      readRemovals(PID),
      NOW + 9000,
    );
    saveRemovals(PID, gone!);
  });
  for (const one of [here, there, here, there]) sync(one, NOW + 10_000);
  assert.deepEqual(shown(here), []);
  assert.deepEqual(shown(there), []);
  assert.deepEqual(
    here.run(() => listReadMangaChapters(PID, "sx-one::7")),
    ["c150"],
  );
});

test("after the X both computers hold the same, and the place stays gone", () => {
  for (const again of ["sx-two::9", "sx-one::7"]) {
    const end = again === "sx-two::9" ? "sx-one::7" : "sx-two::9";
    for (const both of [false, true]) {
      const sync = github();
      const here = device(["sx-one", "sx-two"]);
      const there = device(["sx-one", "sx-two"]);
      for (const one of [here, there])
        one.run(() => {
          linkListing("sx-one::7", listing(5, NAME));
          if (both) linkListing("sx-two::9", listing(5, NAME));
          save(place(end, NAME, "158", NOW - 9000, done));
        });
      here.run(() => save(place(again, NAME, "3", NOW)));
      for (const one of [here, there, here, there]) sync(one, NOW + 5000);
      here.run(() => {
        const names = () => listMangaProgress(PID).map((e) => removalKeys(here.shelf, "r", e.id));
        const before = names();
        pressX();
        const gone = noteChanges(before, names(), readRemovals(PID), NOW + 9000);
        if (gone) saveRemovals(PID, gone);
      });
      for (const one of [here, there, here, there]) sync(one, NOW + 10_000);
      for (const one of [here, there]) {
        // Under one AniList id sync knows both as one title, so the X clears it as 1.6.1 does.
        assert.deepEqual(one.run(kept), both ? [] : [`${end} 158 completed`]);
        assert.deepEqual(
          one.run(() => cards(listMangaProgress(PID), [])),
          [],
          `${end} ${both}`,
        );
      }
    }
  }
});
