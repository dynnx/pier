import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  aboutLine,
  browseItems,
  filterChoices,
  findItems,
  itemsOfList,
  markOf,
  NO_FILTER,
  sectionsOf,
  toggleFilter,
  type BrowseLibrary,
  type BrowseList,
} from "../src/lib/addons-store/browse.ts";
import { MARKS } from "../src/lib/addons-store/browse-marks.ts";
import { FRESH_MS, keptCovers, loadCovers } from "../src/lib/addons-store/browse-covers.ts";
import type { EntryView } from "../src/lib/plugins/types.ts";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});
beforeEach(() => store.clear());

const entry = (id: string, more: Partial<EntryView> = {}): EntryView => ({
  id,
  name: id,
  version: "1",
  lang: ["en"],
  nsfw: false,
  format: "mangayomi",
  installed: false,
  installedId: null,
  installedVersion: null,
  updateAvailable: false,
  repoDisabled: false,
  ...more,
});
const list = (kind: "stream" | "manga" | "ebook", name: string, entries: EntryView[]): BrowseList => ({
  kind,
  repo: {
    kind,
    url: `https://${name}.test/list.json`,
    name,
    host: `${name}.test`,
    format: "mangayomi",
    entries,
    installedCount: 0,
    updates: 0,
    checkedAt: 1,
    error: null,
    loading: false,
    foreign: null,
  },
});
const FREE: BrowseLibrary[] = [
  { kind: "gutendex", name: "Project Gutenberg", about: "Free books", added: true },
];
const plain = { adult: false, language: "en" };
const names = (items: { name: string }[]) => items.map((item) => item.name);
const text = (item: { name: string; about?: string }) => `${item.name} ${item.about ?? ""}`;

test("without a list, only the free libraries are there, under Books", () => {
  const sections = sectionsOf(browseItems(FREE, [], plain));
  assert.deepEqual(
    sections.map((s) => [s.cover, names(s.items)]),
    [["books", ["Project Gutenberg"]]],
  );
});

test("each kind gets its own section, and one that gives two stands in both", () => {
  const items = browseItems(
    [],
    [
      list("stream", "a", [
        entry("film", { format: "android-extension", types: ["movie"] }),
        entry("both", { format: "sora", types: ["anime", "movie"] }),
        entry("sea", { format: "seanime-manga" }),
      ]),
      list("ebook", "b", [entry("novel", { format: "lnreader" })]),
    ],
    plain,
  );
  assert.deepEqual(
    sectionsOf(items).map((s) => [s.cover, names(s.items)]),
    [
      ["books", ["novel"]],
      ["manga", ["sea"]],
      ["anime", ["both"]],
      ["video", ["film", "both"]],
    ],
  );
});

test("the same add-on in two lists is one row, and the installed one wins", () => {
  const items = browseItems(
    [],
    [
      list("manga", "a", [entry("dex")]),
      list("manga", "b", [entry("dex", { installed: true, installedId: "b/dex" })]),
    ],
    plain,
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]!.rowKey, "manga|b/dex");
});

test("a manga source from a mixed list is found under the key Installed gives it", () => {
  const [item] = browseItems(
    [],
    [list("stream", "a", [entry("m", { format: "seanime-manga", installed: true, installedId: "x" })])],
    plain,
  );
  assert.equal(item!.rowKey, "manga|x");
});

test("adult ones and ones their list turned off stay out unless they are installed", () => {
  const entries = [
    entry("ok"),
    entry("adult", { nsfw: true }),
    entry("dead", { repoDisabled: true }),
    entry("mine", { repoDisabled: true, installed: true }),
  ];
  assert.deepEqual(names(browseItems([], [list("manga", "a", entries)], plain)), ["ok", "mine"]);
  assert.deepEqual(names(itemsOfList(list("manga", "a", entries), true)), ["ok", "adult", "mine"]);
});

test("the reader's own language comes first, then every language, then the rest", () => {
  const items = browseItems(
    [],
    [
      list("manga", "a", [
        entry("fr", { lang: ["fr"] }),
        entry("all", { lang: ["multi"] }),
        entry("br", { lang: ["pt-BR"] }),
        entry("pt", { lang: ["pt"] }),
      ]),
    ],
    { adult: false, language: "pt" },
  );
  assert.deepEqual(names(items), ["br", "pt", "all", "fr"]);
});

test("a search takes every word, any order, with or without accents, and a name leads", () => {
  const items = browseItems(
    [],
    [
      list("manga", "a", [
        entry("Pages", { description: "Manga fuerte" }),
        entry("Mángas Read"),
        entry("Other"),
      ]),
    ],
    plain,
  );
  assert.deepEqual(names(findItems(items, "manga", NO_FILTER, text)), ["Mángas Read", "Pages"]);
  assert.deepEqual(names(findItems(items, "read MANGA", NO_FILTER, text)), ["Mángas Read"]);
  assert.deepEqual(names(findItems(items, "  ", NO_FILTER, text)).length, 3);
});

test("a language keeps what is for every language, and dead ends are marked", () => {
  const items = browseItems(
    FREE,
    [
      list("manga", "a", [entry("fr", { lang: ["fr"] }), entry("en")]),
      list("ebook", "b", [entry("novel", { format: "lnreader", lang: ["ja"] })]),
    ],
    plain,
  );
  const french = toggleFilter(NO_FILTER, "langs", "fr");
  assert.deepEqual(names(findItems(items, "", french, text)), ["Project Gutenberg", "fr"]);
  assert.deepEqual(toggleFilter(french, "langs", "fr"), NO_FILTER);
  const manga = toggleFilter(NO_FILTER, "covers", "manga");
  assert.deepEqual(
    filterChoices(items, manga, "langs").filter((c) => c.empty).map((c) => c.value).sort(),
    ["all", "ja"],
  );
  // A choice that is on can always be taken off again.
  const gone = { ...NO_FILTER, langs: ["ko"] };
  assert.deepEqual(filterChoices(items, gone, "langs").find((c) => c.value === "ko"), {
    value: "ko",
    empty: false,
  });
});

test("the line under a name is plain text, and an address is only its site", () => {
  assert.equal(aboutLine("https://www.site.test/a?b=1"), "site.test");
  assert.equal(aboutLine("<b>Reads</b>\n  things"), "Reads things");
  assert.equal(aboutLine("  "), undefined);
});

test("a name always gets the same mark, and names spread over the set", () => {
  assert.equal(markOf("Royal Road"), markOf("  royal  ROAD "));
  assert.ok(MARKS.includes(markOf("")));
  assert.ok(new Set(Array.from({ length: 300 }, (_, i) => markOf(`site ${i}`).name)).size > 20);
});

const signal = () => new AbortController().signal;
const book = (id: string, cover?: string) => ({ id, title: id, cover });

test("covers are kept for a week, and stay when the library is away", async () => {
  const got = await loadCovers(
    "gutendex",
    signal(),
    async () => [book("a", "https://x.test/a.jpg"), book("b"), book("c", "https://x.test/a.jpg")],
    1000,
  );
  assert.deepEqual(got.map((c) => c.id), ["a"]);
  assert.equal(keptCovers("gutendex", 1000 + FRESH_MS - 1).fresh, true);
  const later = keptCovers("gutendex", 1000 + FRESH_MS + 1);
  assert.equal(later.fresh, false);
  assert.deepEqual(later.covers.map((c) => c.id), ["a"]);
  await assert.rejects(loadCovers("gutendex", signal(), async () => Promise.reject(new Error("x"))));
  await assert.rejects(loadCovers("gutendex", signal(), async () => []));
  assert.equal(keptCovers("gutendex", 2000).covers.length, 1);
  assert.equal(keptCovers("archive").covers.length, 0);
});

test("a broken cache is an empty one", () => {
  for (const bad of ["{", "[]", "null", '{"archive":{"at":1,"covers":[{"cover":"javascript:1"}]}}']) {
    localStorage.setItem("harbor.addons.browse-covers.v1", bad);
    assert.deepEqual(keptCovers("archive", 2), { covers: [], fresh: false });
  }
});
