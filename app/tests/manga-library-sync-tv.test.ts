// The Google TV app's version of manga-library-sync.test.ts: the shelf is filled directly instead of
// through the library import.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFile, withNews, writeFile, type CloudFile } from "@/lib/cloud/document";
import { LIBRARY_MAX, mergeLibrary } from "@/lib/cloud/library";
import type { MangaFavEntry } from "@/lib/manga-favorites";
import type { MangaProgressEntry } from "@/lib/manga-progress";
import type { MangaListing } from "@/lib/manga/reading-links";
import {
  heldTimes,
  noteChanges,
  placeManga,
  removalKeys,
  syncManga,
  type MangaShelf,
  type Removals,
} from "@/lib/tv-link/manga";

const NOW = Date.UTC(2026, 11, 19);
const DAY = 86_400_000;
const empty = (): CloudFile => ({ rest: {}, items: {} });

function device(sources: string[] = []) {
  let reading: MangaProgressEntry[] = [];
  let follows: MangaFavEntry[] = [];
  let removals: Removals = {};
  const links = new Map<string, MangaListing>();
  const shelf: MangaShelf = {
    reading: () => reading,
    saveReading: (entries) =>
      void (reading = [...entries, ...reading.filter((e) => !entries.some((x) => x.id === e.id))]),
    dropReading: (ids) => void (reading = reading.filter((e) => !ids.includes(e.id))),
    follows: () => follows,
    addFollows: (entries) => void (follows = [...follows, ...entries]),
    dropFollows: (gone) => void (follows = follows.filter((e) => !gone.some((x) => x.id === e.id))),
    removals: () => removals,
    saveRemovals: (next) => void (removals = next),
    listing: (id) => links.get(id) ?? null,
    link: (id, listing) => void links.set(id, listing),
    sources: () => new Set(sources),
  };
  return {
    shelf,
    unfollow(id: string, at: number) {
      const names = () => follows.map((e) => removalKeys(shelf, "f", e.id));
      const before = names();
      const times = heldTimes(
        before,
        follows.map((e) => e.addedAt),
      );
      follows = follows.filter((e) => e.id !== id);
      removals = noteChanges(before, names(), removals, at, times) ?? removals;
    },
  };
}

/** The two files, as they would lie on GitHub. Returns whether anything was written. */
function github() {
  let files = { f: empty(), r: empty() };
  return {
    get files() {
      return files;
    },
    round(shelf: MangaShelf, now: number): boolean {
      const news = mergeLibrary(shelf, files, now);
      const f = withNews(files.f, news.f, now, false, LIBRARY_MAX);
      const r = withNews(files.r, news.r, now, false, LIBRARY_MAX);
      files = {
        f: f ? parseFile(writeFile(f)) : files.f,
        r: r ? parseFile(writeFile(r)) : files.r,
      };
      return f !== null || r !== null;
    },
  };
}

/** Follows title 1 to `n`, each read up to the chapter of its number, as an import leaves them. */
function fill(
  shelf: MangaShelf,
  n: number,
  addedAt = NOW - 50 * DAY,
  readAt = NOW - 5 * DAY,
): void {
  const held = new Set([...shelf.follows(), ...shelf.reading()].map((e) => e.id));
  const add = Array.from({ length: n }, (_, i) => i + 1);
  shelf.addFollows(
    add
      .filter((id) => !shelf.follows().some((e) => e.id === `al::${id}`))
      .map((id) => ({ id: `al::${id}`, title: `Title ${id}`, addedAt })),
  );
  shelf.saveReading(
    add
      .filter((id) => !held.has(`al::${id}`))
      .map((id) => ({
        id: `al::${id}`,
        title: `Title ${id}`,
        chapterId: "",
        chapterNumber: String(id),
        chapterLabel: `Chapter ${id}`,
        page: 0,
        totalPages: 0,
        updatedAt: readAt,
        completed: true,
      })),
  );
}

test("an imported library of thousands reaches another device whole, then stays quiet", () => {
  const [mac, tv, cloud] = [device(), device(), github()];
  fill(mac.shelf, 3000);
  const started = performance.now();
  assert.equal(cloud.round(mac.shelf, NOW), true);
  assert.equal(cloud.round(tv.shelf, NOW + 1), false);
  assert.ok(performance.now() - started < 5_000);
  assert.equal(tv.shelf.follows().length, 3000);
  assert.equal(tv.shelf.reading().length, 3000);
  const place = tv.shelf.reading().find((e) => e.id === "al::12")!;
  assert.equal(place.chapterNumber, "12");
  assert.equal(place.completed, true);
  assert.equal(place.updatedAt, NOW - 5 * DAY);
  assert.equal(tv.shelf.follows().find((e) => e.id === "al::12")!.addedAt, NOW - 50 * DAY);
  assert.equal(cloud.round(mac.shelf, NOW + 2), false);
});

test("a title taken off goes everywhere, and comes back when it is followed again", () => {
  const [mac, tv, cloud] = [device(), device(), github()];
  fill(mac.shelf, 3);
  cloud.round(mac.shelf, NOW);
  cloud.round(tv.shelf, NOW);
  tv.unfollow("al::2", NOW + 10);
  cloud.round(tv.shelf, NOW + 20);
  cloud.round(mac.shelf, NOW + 30);
  assert.deepEqual(
    mac.shelf.follows().map((e) => e.id),
    ["al::1", "al::3"],
  );
  // Where it was read is a list of its own.
  assert.equal(mac.shelf.reading().length, 3);

  fill(mac.shelf, 3, NOW + 40);
  cloud.round(mac.shelf, NOW + 50);
  cloud.round(tv.shelf, NOW + 60);
  assert.equal(tv.shelf.follows().length, 3);
  assert.equal(cloud.round(mac.shelf, NOW + 70), false);
});

test("the place read last wins, and a source only one device has is no obstacle", () => {
  const [mac, tv, cloud] = [device(["sx-comix"]), device(), github()];
  mac.shelf.link("sx-comix::x", { key: "a:7", id: 7, title: "Title 7", altTitles: [], genres: [] });
  fill(tv.shelf, 7);
  const others = tv.shelf.reading().filter((e) => e.id !== "al::7");
  tv.shelf.dropReading(others.map((e) => e.id));
  mac.shelf.saveReading([
    {
      id: "sx-comix::x",
      title: "Title 7",
      sourceId: "sx-comix",
      chapterId: "c9",
      chapterNumber: "9",
      chapterLabel: "Chapter 9",
      page: 4,
      totalPages: 20,
      updatedAt: NOW,
    },
  ]);
  cloud.round(tv.shelf, NOW);
  cloud.round(mac.shelf, NOW);
  assert.equal(mac.shelf.reading()[0].chapterNumber, "9");
  cloud.round(tv.shelf, NOW);
  assert.deepEqual(
    tv.shelf.reading().map((e) => [e.id, e.chapterNumber, e.page]),
    [["al::7", "9", 4]],
  );
});

test("what a phone gets stays under its limit", () => {
  const mac = device();
  fill(mac.shelf, 3000);
  const answer = syncManga({}, mac.shelf, NOW);
  assert.ok(JSON.stringify(answer).length < 512 * 1024);
  assert.ok((answer.follows as unknown[]).length > 1000);
});

test("a store that could not be read is not a library thrown away", () => {
  const names = Array.from({ length: 40 }, (_, i) => [`f|a:${i + 1}`]);
  assert.equal(noteChanges(names, [], {}, NOW), null);
  assert.deepEqual(noteChanges(names.slice(0, 2), names.slice(0, 1), {}, NOW), { "f|a:2": NOW });
});

test("rubbish in the files is passed over", () => {
  const tv = device();
  const f = empty();
  f.items = {
    "f|a:1": { at: 5, v: "text" },
    "f|a:2": { at: 5, v: { title: "Other", al: 3 } },
    "r|a:4": { at: 5, v: { title: "Wrong list", al: 4 } },
    "f|a:9": { at: 5, v: { title: "Good", al: 9 } },
  };
  mergeLibrary(tv.shelf, { f, r: empty() }, NOW);
  assert.deepEqual(
    tv.shelf.follows().map((e) => e.id),
    ["al::9"],
  );
});

const HOUR = 3_600_000;
const placeOf = (chapter: number, updatedAt: number, id = "al::7"): MangaProgressEntry => ({
  id,
  title: "Title 7",
  chapterId: "",
  chapterNumber: String(chapter),
  chapterLabel: `Chapter ${chapter}`,
  page: 1,
  totalPages: 20,
  updatedAt,
});

test("a place read on a clock that runs ahead keeps its moment, so it is not new at every sync", () => {
  const [mac, phone, cloud] = [device(), device(), github()];
  phone.shelf.saveReading([placeOf(5, NOW + HOUR)]);
  phone.shelf.addFollows([{ id: "al::7", title: "Title 7", addedAt: NOW + HOUR }]);
  cloud.round(phone.shelf, NOW + HOUR);
  cloud.round(mac.shelf, NOW);
  assert.equal(mac.shelf.reading()[0].updatedAt, NOW + HOUR);
  assert.equal(mac.shelf.follows()[0].addedAt, NOW + HOUR);
  assert.equal(cloud.round(mac.shelf, NOW + 1000), false);

  // Read on here: noted later than what is known (manga-moment.test.ts).
  mac.shelf.saveReading([placeOf(6, NOW + HOUR + 1000)]);
  for (const at of [2000, 3000]) cloud.round(mac.shelf, NOW + at);
  assert.equal(mac.shelf.reading()[0].chapterNumber, "6");
  cloud.round(phone.shelf, NOW + HOUR + 5000);
  assert.equal(phone.shelf.reading()[0].chapterNumber, "6");
});

test("a title taken off here stays off, though it was followed on a clock that runs ahead", () => {
  const [mac, phone, cloud] = [device(), device(), github()];
  phone.shelf.addFollows([{ id: "al::7", title: "Title 7", addedAt: NOW + HOUR }]);
  cloud.round(phone.shelf, NOW + HOUR);
  cloud.round(mac.shelf, NOW);
  mac.unfollow("al::7", NOW + 1000);
  cloud.round(mac.shelf, NOW + 2000);
  assert.equal(mac.shelf.follows().length, 0);
  cloud.round(phone.shelf, NOW + HOUR + 3000);
  assert.equal(phone.shelf.follows().length, 0);
});

test("the phone's own exchange keeps those moments too", () => {
  const { shelf } = device();
  const told = { al: 7, title: "Title 7", label: "Chapter 5", chapter: "5", at: NOW + HOUR };
  const body = { reading: [told], follows: [], removed: { "f|a:9": NOW + HOUR } };
  const reply = syncManga(body, shelf, NOW) as { removed: Removals };
  assert.equal(shelf.reading()[0].updatedAt, NOW + HOUR);
  assert.equal(reply.removed["f|a:9"], NOW + HOUR);
  shelf.saveReading([placeOf(6, NOW + HOUR + 1000)]);
  syncManga(body, shelf, NOW + 5000);
  assert.equal(shelf.reading()[0].chapterNumber, "6");
  // One that is days off too: held back to now, it would look new at every exchange.
  syncManga({ ...body, reading: [{ ...told, al: 8, at: NOW + 3 * DAY }] }, shelf, NOW);
  assert.equal(shelf.reading().find((e) => e.id === "al::8")!.updatedAt, NOW + 3 * DAY);
});

test("a chapter asked for from the phone counts as newer than a place from the future", () => {
  const { shelf } = device();
  shelf.saveReading([placeOf(5, NOW + HOUR)]);
  placeManga({ al: 7, title: "Title 7", label: "Chapter 6", chapter: "6" }, shelf, NOW);
  assert.equal(shelf.reading()[0].updatedAt, NOW + HOUR + 1000);
});
