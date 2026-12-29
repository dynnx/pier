import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import type { MangaProgressEntry } from "../src/lib/manga-progress.ts";

(globalThis as { document?: unknown }).document = Object.assign(new EventTarget(), {
  visibilityState: "visible",
  documentElement: {},
});
const { addEBookBookmark, loadEBookAnnotations, loadEBookBookmarks, saveEBookAnnotation } =
  await import("../src/lib/ebook/reader-state.ts");
const {
  dropMangaProgress,
  listMangaProgress,
  listReadMangaChapters,
  mangaProgressReadable,
  placeMangaProgress,
  recordMangaChapterRead,
  recordMangaProgress,
  removeMangaProgress,
} = await import("../src/lib/manga-progress.ts");

const BASE = "harbor.mangaread.v1.p_a_b";
const READ = "harbor.mangaread.chapters.v1.p_a_b";
const CUT = '[{"id":"manga-';
const part = (i: number, base = BASE) => `${base}.bucket.${i}`;
const place = (n: number): MangaProgressEntry => ({
  id: `manga-${n}`,
  title: `Title ${n} ${"x".repeat(300)}`,
  chapterId: "c1",
  chapterNumber: "1",
  chapterLabel: "Chapter 1",
  page: 3,
  totalPages: 20,
  updatedAt: 1_000 + n,
});
const parts = (base = BASE) =>
  Array.from({ length: 32 }, (_, i) => localStorage.getItem(part(i, base)));
/** In which part a title is kept. */
const partOf = (id: string, base = BASE) => parts(base).findIndex((p) => p?.includes(`"${id}"`));

/** A library big enough to be kept in 32 parts, one of which was cut off. */
function library(): { broken: number; held: Set<string>; before: Array<string | null> } {
  localStorage.clear();
  placeMangaProgress(
    "p_a_b",
    Array.from({ length: 300 }, (_, n) => place(299 - n)),
  );
  assert.equal(localStorage.getItem(BASE), '{"sharded":1}');
  const broken = partOf("manga-7");
  const lost = new Set(
    (JSON.parse(localStorage.getItem(part(broken))!) as MangaProgressEntry[]).map((e) => e.id),
  );
  const held = new Set(listMangaProgress("p_a_b").map((e) => e.id));
  for (const id of lost) held.delete(id);
  localStorage.setItem(part(broken), CUT);
  return { broken, held, before: parts() };
}
const ids = () => new Set(listMangaProgress("p_a_b").map((e) => e.id));
const outside = (broken: number) => (_: unknown, i: number) => i !== broken;

test("one damaged part of the reading list hides only its own titles", () => {
  const { held } = library();
  assert.ok(held.size > 250);
  assert.deepEqual(ids(), held);
  assert.equal(mangaProgressReadable("p_a_b"), false);
});

test("a place from another device leaves the other parts and the damaged one as they were", () => {
  const { broken, held, before } = library();
  const other = [...held][0];
  placeMangaProgress("p_a_b", [{ ...place(0), id: other, page: 9, updatedAt: 9_000 }]);
  const changed = partOf(other);
  const same = (_: unknown, i: number) => i !== changed;
  assert.deepEqual(parts().filter(same), before.filter(same));
  assert.equal(localStorage.getItem(part(broken)), CUT);
  dropMangaProgress("p_a_b", [other]);
  held.delete(other);
  assert.deepEqual(ids(), held);
  assert.equal(localStorage.getItem(part(broken)), CUT);
});

test("reading a title of the damaged part again keeps the old text beside it", () => {
  const { broken, before } = library();
  recordMangaProgress("p_a_b", { ...place(7), page: 5 });
  assert.equal(listMangaProgress("p_a_b").find((e) => e.id === "manga-7")?.page, 5);
  assert.equal(localStorage.getItem(`${part(broken)}.damaged`), CUT);
  assert.deepEqual(parts().filter(outside(broken)), before.filter(outside(broken)));
  assert.equal(mangaProgressReadable("p_a_b"), true);
  removeMangaProgress("p_a_b");
  assert.equal(localStorage.getItem(`${part(broken)}.damaged`), null);
});

test("a damaged mark does not hide the parts beside it", () => {
  library();
  const { held } = library();
  localStorage.setItem(BASE, '{"shar');
  assert.deepEqual(ids(), held);
  recordMangaProgress("p_a_b", place(900));
  held.add("manga-900");
  assert.deepEqual(ids(), held);
});

test("a small damaged list is kept beside the new one", () => {
  localStorage.clear();
  localStorage.setItem(BASE, CUT);
  localStorage.setItem(READ, '{"manga-1":["c');
  recordMangaProgress("p_a_b", place(1));
  recordMangaChapterRead("p_a_b", "manga-1", "c2");
  assert.deepEqual([...ids()], ["manga-1"]);
  assert.deepEqual(listReadMangaChapters("p_a_b", "manga-1"), ["c2"]);
  assert.equal(localStorage.getItem(`${BASE}.damaged`), CUT);
  assert.equal(localStorage.getItem(`${READ}.damaged`), '{"manga-1":["c');
});

test("bookmarks and notes that can't be read are kept beside the new ones", () => {
  localStorage.clear();
  const marks = "harbor.ebook.bookmarks.v1.p_a_b.book";
  const notes = "harbor.ebook.annotations.v1.p_a_b.book";
  localStorage.setItem(marks, CUT);
  localStorage.setItem(notes, CUT);
  addEBookBookmark("p_a_b", {
    bookId: "book",
    chapterId: "c1",
    chapterTitle: "One",
    line: 4,
    preview: "",
  });
  saveEBookAnnotation("p_a_b", "book", { chapterId: "c1", ranges: [], text: "note" } as never);
  assert.equal(loadEBookBookmarks("p_a_b", "book").length, 1);
  assert.equal(loadEBookAnnotations("p_a_b", "book").length, 1);
  assert.equal(localStorage.getItem(`${marks}.damaged`), CUT);
  assert.equal(localStorage.getItem(`${notes}.damaged`), CUT);
});

test("a backup can still be made, with everything that can be read", async () => {
  const { held } = library();
  const { buildBackup } = await import("../src/lib/backup.ts");
  const saved = JSON.parse((await buildBackup(["manga"])).data[BASE]);
  assert.deepEqual(new Set(saved.map((e: MangaProgressEntry) => e.id)), held);
});
