import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/ebook/providers.ts", import.meta.url), "utf8");
const view = readFileSync(new URL("../src/views/ebook.tsx", import.meta.url), "utf8");
const mixed = readFileSync(
  new URL("../src/views/big-picture/books/use-mixed-books.ts", import.meta.url),
  "utf8",
);

const cut = (from: string, to: string) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return source.slice(start, end);
};
function run<T>(code: string, names: Record<string, unknown>, result: string): T {
  const plain = code.replace(/^export /gm, "");
  const js = ts.transpile(plain, { target: ts.ScriptTarget.ES2022 });
  return new Function(...Object.keys(names), `${js}\nreturn ${result};`)(
    ...Object.values(names),
  ) as T;
}

type Row = { id: string; title: string; volume?: string; volumeTitle?: string };
const chapters = run<(value: unknown) => Row[]>(
  cut("function titleVolume(", "function sourceTitle(") +
    cut("/** A row whose whole title", "function pluginContent("),
  {
    record: (value: unknown) => (value && typeof value === "object" ? value : {}),
    text: (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined),
    scalarText: (value: unknown) => (value == null || value === "" ? undefined : String(value)),
  },
  "pluginChapters",
);
const brief = (rows: Row[]) => rows.map((row) => [row.id, row.title, row.volumeTitle]);

test("chapters called Part 1 or Book I are in the list", () => {
  assert.deepEqual(
    brief(
      chapters([
        { id: "1", title: "Part 1" },
        { id: "2", title: "Part 2" },
        { id: "3", title: "Part 3" },
      ]),
    ),
    [
      ["1", "Part 1", undefined],
      ["2", "Part 2", undefined],
      ["3", "Part 3", undefined],
    ],
  );
});

test("a part with text of its own is a chapter and still names the ones after it", () => {
  assert.deepEqual(
    brief(
      chapters([
        { id: "1", title: "Book I" },
        { id: "2", title: "The road" },
        { id: "3", title: "Book II" },
        { id: "4", title: "The sea" },
      ]),
    ),
    [
      ["1", "Book I", "Book I"],
      ["2", "The road", "Book I"],
      ["3", "Book II", "Book II"],
      ["4", "The sea", "Book II"],
    ],
  );
});

test("a heading with nothing to open is still only a heading", () => {
  assert.deepEqual(brief(chapters([{ title: "Volume 2" }, { id: "9", title: "Home" }])), [
    ["9", "Home", "Volume 2"],
  ]);
});

test("a part the source already sorted keeps the source's volume", () => {
  assert.deepEqual(
    brief(chapters([{ id: "1", title: "Part 1", volume: "4", volumeTitle: "The fall" }])),
    [["1", "Part 1", "The fall"]],
  );
});

type Page = { items: unknown[]; hasMore: boolean; failed?: boolean; cursor: object };
const good = {
  id: "good",
  name: "Good",
  popular: async () => [{ id: "b", title: "B", authors: [] }],
};
const ended = { id: "ended", name: "Ended", popular: async () => [] };
const broken = {
  id: "broken",
  name: "Broken",
  popular: async () => {
    throw new Error("500");
  },
};
const loaders = (all: { popular: unknown }[]) => {
  const list = all.map((one) => ({ ...one, search: async () => [] }));
  const same = <T>(items: T) => items;
  const names = {
    providers: async () => list,
    selectedProviders: same,
    mergeEBookMetadata: same,
    dedupeEBooks: same,
    applyLocalEBookDetails: same,
    withMetadata: async (items: unknown) => items,
    inSearchOrder: (all: unknown[], _h: unknown, _r: unknown, each: (one: unknown) => unknown) =>
      all.map(each),
    isHeavy: () => false,
    isRemote: () => true,
    searchErrorText: () => "No answer",
    timedProviderSearch: (one: typeof good) => one.popular(),
    filterEBookMatches: (_query: string, items: unknown) => items,
    eBooksMatch: () => false,
    sourceEBookDetail: async () => null,
    isPastedLink: () => false,
  };
  const page = run<(query: string | undefined) => Promise<Page>>(
    cut("export async function loadSourceEBookPage(", "export async function browseSourceEBooks("),
    names,
    "loadSourceEBookPage",
  );
  const catalog = run<() => Promise<Page>>(
    cut("export async function loadSourceEBookCatalogPage(", "// Network search must not keep"),
    names,
    "loadSourceEBookCatalogPage",
  );
  return [() => page(undefined), () => page("dracula"), () => catalog()];
};

test("a page that failed is told apart from the end of the list", async () => {
  for (const load of loaders([broken])) assert.equal((await load()).failed, true);
  for (const load of loaders([ended, broken])) assert.equal((await load()).failed, true);
  for (const load of loaders([ended])) {
    const page = await load();
    assert.equal(page.failed, false);
    assert.equal(page.hasMore, false);
  }
  // One that did answer goes on as before.
  for (const load of loaders([good, broken])) {
    const page = await load();
    assert.equal(page.failed, false);
    assert.equal(page.hasMore, true);
  }
});

test("both book screens ask again after a failed page instead of ending", () => {
  assert.match(view, /if \(page\.failed\) throw new Error/);
  assert.match(view, /setMoreAttempt\(\(attempt\) => attempt \+ 1\)/);
  assert.match(view, /onRetry \? t\("Couldn't load books"\)/);
  assert.match(mixed, /if \(page\.failed\) throw new Error/);
});
