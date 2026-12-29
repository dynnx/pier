import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { beforeEach } from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import type { EBook } from "../src/lib/ebook/api";

// A built-in book source of another version of Pier, here one with a made-up name: it is not shown,
// nothing else changes, and it is not taken off the person's other devices.
const sources = await import("../src/lib/ebook/sources");
const { registerEBookSyncSection } = await import("../src/lib/ebook/sync-section");
const { sectionAdapter } = await import("../src/lib/profile-sync/sections");
const { listEBookProviders, sourceEBookChapters, sourceEBookDetail } =
  await import("../src/lib/ebook/providers");
const reader = await import("../src/lib/ebook/reader-state");
const library = await import("../src/lib/ebook/library");
const { downloadedBookRoute } = await import("../src/lib/ebook/downloaded-book");
const { ALL_SECTION_KEYS, applyBackup, buildBackup, parseBackup } =
  await import("../src/lib/backup.ts");

registerEBookSyncSection();
const sync = sectionAdapter("ebook")!;
type Shared = { v: 1; sources: { id: string }[]; resumes: unknown[] };

const KEY = "harbor.ebook.sources.v1";
const GONE_KIND = "madeupshelf";
const entry = (kind: string, id = `${kind}:abc12`) => ({
  id,
  name: kind,
  kind,
  location: `https://${kind}.example`,
});
const GONE = entry(GONE_KIND);
const FEED = entry("opds", "own-opds-1");
const MANY = entry("manybooks");
const ARCHIVE = entry("archive");
const ALL = [FEED, GONE, MANY, ARCHIVE];
const BOOK = `source:${encodeURIComponent(GONE.id)}:item-1`;
const ME = "p_mqxx2agk_ez1zro";
const CHILD = "p_mqxx2agk_child1";

const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const kept = () => ids(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
const shown = () => sources.listEBookSources().map((one) => one.id);
const ids = (list: { id: string }[]) => list.map((one) => one.id);
const as = (activeId: string) =>
  put("harbor.profiles.v1", {
    activeId,
    profiles: [
      { id: ME, name: "Sam", isPrimary: true },
      { id: CHILD, name: "Kim", kid: { maxAge: 7 } },
    ],
  });
const book = (id: string): EBook => ({
  id,
  source: "source",
  providerId: GONE.id,
  title: "Rain",
  authors: ["Somebody"],
  description: "",
  genres: [],
});

beforeEach(() => {
  localStorage.clear();
  as(ME);
});

test("after the update it is gone from every list, the others stay in their order", async () => {
  put(KEY, ALL);
  assert.deepEqual(shown(), ids([FEED, MANY, ARCHIVE]));
  assert.ok(!(await listEBookProviders()).some((one) => one.id === GONE.id));
});

test("adding and removing others never loses it, nor their order", () => {
  put(KEY, ALL);
  sources.addEBookGutendex();
  sources.removeEBookSource(MANY.id);
  assert.deepEqual(shown(), [FEED.id, ARCHIVE.id, sources.freeLibraryId("gutendex")]);
  assert.deepEqual(kept(), [FEED.id, GONE.id, ARCHIVE.id, sources.freeLibraryId("gutendex")]);
});

test("as the only source it leaves the page empty, as if none was added", async () => {
  put(KEY, [GONE]);
  assert.deepEqual(shown(), []);
  assert.deepEqual(await listEBookProviders(), []);
});

test("an entry that is no source at all is still left out", () => {
  put(KEY, [null, 5, { id: "x" }, { ...FEED, kind: 7 }, FEED]);
  assert.deepEqual(shown(), [FEED.id]);
  sources.addEBookGutendex();
  assert.equal(kept().length, 2);
});

test("a sync round with an older device takes nothing off it and shows nothing here", () => {
  put(KEY, [FEED, MANY]);
  const theirs = { v: 1, sources: [FEED, GONE, ARCHIVE], resumes: [] };
  const joined = sync.merge!(sync.read(ME), theirs) as Shared;
  assert.notEqual(sync.write(ME, joined), false);
  assert.deepEqual(shown().sort(), ids([FEED, MANY, ARCHIVE]).sort());
  const sent = sync.read(ME) as Shared;
  assert.deepEqual(ids(sent.sources).sort(), ids([FEED, GONE, ARCHIVE, MANY]).sort());
  assert.deepEqual(sync.merge!(sync.read(ME), sent), sent, "the next round has nothing to send");
});

test("as the only thing there it is not reported as an emptied list", () => {
  put(KEY, [GONE]);
  assert.deepEqual(ids((sync.read(ME) as Shared).sources), [GONE.id]);
});

test("an older backup brings everything back but the source", async () => {
  put(KEY, ALL);
  library.toggleEBookLibrary(book(BOOK));
  const file = JSON.stringify(await buildBackup([...ALL_SECTION_KEYS]));
  localStorage.clear();
  as(ME);
  const read = parseBackup(file);
  assert.ok(read.ok);
  await applyBackup(read.backup);
  assert.deepEqual(shown().sort(), ids([FEED, MANY, ARCHIVE]).sort());
  assert.deepEqual(ids(library.ebookLibrary()), [BOOK]);
});

test("its books keep their place, bookmarks and notes, for everybody", async () => {
  put(KEY, ALL);
  for (const who of [ME, CHILD]) {
    as(who);
    library.toggleEBookLibrary(book(BOOK));
    reader.saveEBookResume(who, BOOK, { chapterId: "c1", chapterTitle: "One", bookProgress: 40 });
    reader.addEBookBookmark(who, { bookId: BOOK, chapterId: "c1", line: 3 } as never);
    reader.saveEBookAnnotation(who, BOOK, { id: "n1", chapterId: "c1", note: "Look" } as never);
  }
  sources.addEBookGutendex();
  for (const who of [ME, CHILD]) {
    as(who);
    assert.ok(!shown().includes(GONE.id), who);
    assert.deepEqual(ids(library.ebookLibrary()), [BOOK], who);
    assert.equal(reader.loadEBookResume(who, BOOK)?.bookProgress, 40, who);
    assert.equal(reader.loadEBookBookmarks(who, BOOK).length, 1, who);
    assert.equal(reader.loadEBookAnnotations(who, BOOK).length, 1, who);
  }
  // Opening one answers at once and is not an error.
  assert.deepEqual(await sourceEBookChapters(BOOK), []);
  assert.equal(await sourceEBookDetail(BOOK), null);
});

test("only a book of a source Pier does not have is said to be without one", () => {
  const { isFromMissingSource } = sources;
  assert.equal(isFromMissingSource(BOOK), true);
  const route = (id: string) => `source:${encodeURIComponent(id)}:item:1`;
  for (const id of [
    downloadedBookRoute("d1"),
    ...["local", "html", "gutendex", "archive", "openlibrary", "unglue", "manybooks", "bdebooks"]
      .map((kind) => route(`${kind}:abc12`)),
    route("own-opds-1x2y"),
    route("ln-some.plugin"),
    route("my-extension"),
    "anilist:30013",
    "openlibrary:OL66554W",
  ])
    assert.equal(isFromMissingSource(id), false, id);
});

test("both book pages and a download say it in one sentence, and offer another source only when there is one", () => {
  const page = readFileSync(new URL("../src/views/ebook.tsx", import.meta.url), "utf8");
  const tv = readFileSync(
    new URL("../src/views/big-picture/books/bp-book-page.tsx", import.meta.url),
    "utf8",
  );
  const download = readFileSync(
    new URL("../src/lib/ebook/offline-export.ts", import.meta.url),
    "utf8",
  );
  for (const text of [page, tv, download])
    assert.match(
      text,
      /isFromMissingSource\([\w.]+\)\s*\?[\s(<>p]*\{?t\("The source of this book is no longer in Pier\."\)/,
    );
  assert.match(page, /\{otherSource && \(\s*<button/);
});
