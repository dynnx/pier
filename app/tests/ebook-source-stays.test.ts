import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// The effect of the book page that looks for sources, run by itself.
const text = readFileSync(new URL("../src/views/ebook.tsx", import.meta.url), "utf8");
const tree = ts.createSourceFile(
  "ebook.tsx",
  text,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
let effect = "";
const visit = (node: ts.Node): void => {
  if (
    ts.isCallExpression(node) &&
    node.expression.getText(tree) === "useEffect" &&
    node.arguments[0].getText(tree).includes("setResolvingSource(existing")
  )
    effect = node.arguments[0].getText(tree);
  ts.forEachChild(node, visit);
};
visit(tree);
const code = ts.transpileModule(`exports.run = ${effect}`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

type Book = { id: string; title: string; source: string; authors: string[]; books?: Book[] };
const copy = (id: string): Book => ({ id, title: "Rain", source: "source", authors: [] });

/** The book page: its sources, and what a search in the background finds. */
function page() {
  const shown = { options: [] as Book[], route: null as string | null };
  const sourcesForBook = { current: undefined };
  const set =
    <K extends keyof typeof shown>(key: K) =>
    (value: any) => {
      shown[key] = typeof value === "function" ? value(shown[key]) : value;
    };
  let stop: (() => void) | undefined;
  async function show(ebook: Book, found: Book[]) {
    stop?.();
    const scope: Record<string, unknown> = {
      ebook,
      ebookId: ebook.id,
      sourcesForBook,
      sourceCandidates: [],
      setSourceOptions: set("options"),
      setSourceRoute: set("route"),
      setResolvingSource: () => {},
      searchSourceEBookCatalog: async () => found,
      sourceEBookDetail: async () => null,
      eBooksMatch: (left: Book, right: Book) => left.title === right.title,
      dedupeEBooks: (books: Book[]) => books,
      onSourcesResolved: () => {},
    };
    const exports: { run?: () => () => void } = {};
    new Function(...Object.keys(scope), "exports", code)(...Object.values(scope), exports);
    stop = exports.run!();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const ids = () => shown.options.map((book) => book.id).sort();
  return { shown, show, ids, pick: (id: string) => (shown.route = id) };
}
const book = (id: string, copies: Book[]): Book => ({ ...copy(id), books: copies });

test("the source someone picked stays when another copy of the book is found", async () => {
  const h = page();
  await h.show(book("rain", [copy("a"), copy("b")]), []);
  assert.equal(h.shown.route, "a");
  h.pick("b");
  await h.show(book("rain", [copy("a"), copy("b"), copy("c")]), []);
  assert.equal(h.shown.route, "b");
  assert.deepEqual(h.ids(), ["a", "b", "c"]);
});

test("a source found by the search stays when the next search does not find it", async () => {
  const h = page();
  await h.show(book("rain", [copy("a")]), [copy("d")]);
  h.pick("d");
  await h.show(book("rain", [copy("a"), copy("c")]), []);
  assert.equal(h.shown.route, "d");
  assert.deepEqual(h.ids(), ["a", "c", "d"]);
});

test("another book starts with its own sources", async () => {
  const h = page();
  await h.show(book("rain", [copy("a"), copy("b")]), []);
  h.pick("b");
  await h.show({ ...book("snow", [{ ...copy("x"), title: "Snow" }]), title: "Snow" }, []);
  assert.equal(h.shown.route, "x");
  assert.equal(h.ids().includes("a"), false);
});
