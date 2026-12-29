import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

function shelf(paths: string[], broken: string[]) {
  const source = readFileSync("src/lib/ebook/providers.ts", "utf8");
  const tree = ts.createSourceFile("providers.ts", source, ts.ScriptTarget.Latest, true);
  const part = tree.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === "localProvider",
  )!;
  const code = ts.transpileModule(`${part.getText(tree)}\nreturn localProvider;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const scope = {
    applyLocalEBookDetails: (book: unknown) => book,
    routeId: (...ids: string[]) => ids.join(":"),
    isPdfPath: (path: string) => path.endsWith(".pdf"),
    localPackage: async (path: string) => {
      if (broken.includes(path)) throw new Error("Not a book");
      return {
        title: `Title of ${path}`,
        authors: ["Author"],
        description: "",
        subjects: [],
        chapters: [{ path: "one.xhtml", title: `First of ${path}` }],
      };
    },
    epubChapterLocationSources: (_chapters: unknown, books: Map<string, unknown>) => [
      ...books.keys(),
    ],
  };
  const make = new Function(...Object.keys(scope), code)(...Object.values(scope));
  return make({ id: "local:x", name: "Books" }, async () => ({ title: "Series", paths }));
}

// BUG 381: one cut off EPUB hid the whole series.
test("the readable volumes stay beside a broken one", async () => {
  const books = shelf(["1.epub", "2.epub", "3.epub"], ["1.epub"]);
  assert.deepEqual((await books.detail("b")).authors, ["Author"]);
  const chapters = await books.chapters("b");
  assert.deepEqual(
    chapters.map((chapter: { title: string }) => chapter.title),
    ["First of 2.epub", "First of 3.epub"],
  );
  assert.deepEqual(
    chapters.map((chapter: { volume: string }) => chapter.volume),
    ["2", "3"],
  );
  assert.deepEqual(await books.chapterLocations("b", chapters), ["2.epub", "3.epub"]);
});

test("a book with nothing readable still says what is wrong", async () => {
  const books = shelf(["1.epub"], ["1.epub"]);
  await assert.rejects(books.detail("b"), /Not a book/);
  await assert.rejects(books.chapters("b"), /Not a book/);
});
