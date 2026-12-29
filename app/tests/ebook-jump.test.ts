import assert from "node:assert/strict";
import test from "node:test";
import { chapterAt, isPdfChapter, lineAt } from "../src/lib/ebook/jump.ts";

test("a place from another device leads to the chapter and paragraph the reader would have noted for it", () => {
  const text = Array.from({ length: 101 }, (_, i) => `Paragraph ${i}`).join("\n\n");
  // As harbor-reader.tsx keeps it: whole percents of the whole book.
  const noted = (index: number, line: number, chapters: number) =>
    Math.round(((index + line / 100) / chapters) * 100) / 100;
  for (const chapters of [1, 2, 4, 5, 10])
    for (let index = 0; index < chapters; index += 1)
      for (const line of [0, 50, 90]) {
        const p = noted(index, line, chapters);
        const at = chapterAt(p, chapters);
        assert.ok(at);
        assert.equal(noted(at.index, lineAt(text, at.within), chapters), p);
      }
  assert.deepEqual(chapterAt(0.5, 10)?.index, 5);
});

test("the ends of a book, and no book", () => {
  assert.deepEqual(chapterAt(1, 3), { index: 2, within: 1 });
  assert.equal(chapterAt(0, 3)?.index, 0);
  assert.equal(chapterAt(0.5, 0), null);
  assert.equal(chapterAt(Number.NaN, 3), null);
  assert.equal(lineAt("", 0.5), 0);
  assert.equal(lineAt("one\n\ntwo", 1), 1);
  assert.equal(isPdfChapter(JSON.stringify(["/a/b.pdf", "pdf:3"])), true);
  assert.equal(isPdfChapter("OEBPS/ch3.xhtml"), false);
});
