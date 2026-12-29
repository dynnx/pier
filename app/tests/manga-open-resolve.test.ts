// @ts-expect-error Node test types are outside the browser tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are outside the browser tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are outside the browser tsconfig.
import test from "node:test";
import ts from "typescript";

type Summary = { id: string; title: string; cover?: string; altTitle?: string };

type Mocks = {
  detail: Summary | null;
  detailError?: Error;
  asked?: string[];
  library: Summary[];
  everywhere: Summary[];
  streamCalls: number;
  everywhereCalls: number;
};

function transpile(relPath: string, requireFn: (id: string) => unknown) {
  const source = readFileSync(new URL(`../src/lib/${relPath}`, import.meta.url), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, any> = {};
  new Function("require", "exports", js)(requireFn, exports);
  return exports;
}

const titleModule = transpile("manga/title.ts", () => {
  throw new Error("title.ts should have no runtime dependencies");
});

const sourceFailure = transpile("manga/source-failure.ts", () => ({}));

function load(mocks: Mocks) {
  return transpile("manga/open-resolve.ts", (id) => {
    if (id === "@/lib/manga/api") {
      return {
        mangaDetail: async () => {
          if (mocks.detailError) throw mocks.detailError;
          return mocks.detail;
        },
        searchMangaEverywhere: async () => {
          mocks.everywhereCalls += 1;
          return mocks.everywhere;
        },
      };
    }
    if (id === "@/lib/manga/sources/aggregate") {
      return {
        streamAll: async (ask: (provider: unknown) => Promise<Summary[]>) => {
          mocks.streamCalls += 1;
          if (!mocks.detailError) return mocks.library;
          const found = await Promise.all(
            ["a", "b"].map((id) =>
              ask({
                id,
                search: async () => {
                  mocks.asked?.push(id);
                  return mocks.library.filter((hit) => hit.id.startsWith(`${id}::`));
                },
              }),
            ),
          );
          return found.flat();
        },
      };
    }
    if (id === "@/lib/manga/title") return titleModule;
    if (id === "@/lib/manga/source-failure") return sourceFailure;
    if (id === "@/lib/manga/types") return {};
    throw new Error(`Unexpected dependency: ${id}`);
  });
}

function freshMocks(overrides: Partial<Mocks> = {}): Mocks {
  return {
    detail: null,
    library: [],
    everywhere: [],
    streamCalls: 0,
    everywhereCalls: 0,
    ...overrides,
  };
}

test("title matching is Unicode-aware and color-tag aware", () => {
  const mod = load(freshMocks());
  const match = mod.mangaTitlesMatch as (q: string, c: string, alt?: string) => boolean;
  assert.equal(match("アクマ", "アクマ"), true, "Japanese titles compare");
  assert.equal(match("アクマ", "アクマちゃん"), false);
  assert.equal(match("Solo Leveling (Color)", "Solo Leveling"), true);
  assert.equal(match("Solo Leveling", "Solo Leveling: Ragnarok"), false);
  assert.equal(match("呪術廻戦", "呪術廻戦", "Jujutsu Kaisen"), true);
});

test("a stored id whose title still matches is trusted, with no search", async () => {
  const mocks = freshMocks({ detail: { id: "suwayomi~1~42", title: "Akuma" } });
  const mod = load(mocks);
  const resolved = await mod.resolveMangaOpen({ id: "suwayomi~1~42", title: "Akuma" });
  assert.deepEqual(resolved, { id: "suwayomi~1~42", title: "Akuma", cover: undefined });
  assert.equal(mocks.streamCalls, 0);
  assert.equal(mocks.everywhereCalls, 0);
});

test("an id reused by a different manga is rejected and re-resolved via the library", async () => {
  const mocks = freshMocks({
    detail: { id: "suwayomi~1~42", title: "Some Other Manga" },
    library: [{ id: "suwayomi~1~99", title: "アクマ" }],
  });
  const mod = load(mocks);
  const resolved = await mod.resolveMangaOpen({ id: "suwayomi~1~42", title: "アクマ" });
  assert.deepEqual(resolved, { id: "suwayomi~1~99", title: "アクマ", cover: undefined });
  assert.equal(mocks.streamCalls, 1, "library-backed search is used");
  assert.equal(mocks.everywhereCalls, 0);
});

test("the library search resolves a Japanese title the extension search would miss", async () => {
  const mocks = freshMocks({
    library: [{ id: "suwayomi~7~5", title: "アクマ", cover: "cover.jpg" }],
  });
  const mod = load(mocks);
  const resolved = await mod.resolveMangaOpen({ id: "suwayomi~1~1", title: "アクマ" });
  assert.deepEqual(resolved, { id: "suwayomi~7~5", title: "アクマ", cover: "cover.jpg" });
  assert.equal(mocks.everywhereCalls, 0);
});

test("the everywhere search is the last resort", async () => {
  const mocks = freshMocks({ everywhere: [{ id: "other~1", title: "Akuma" }] });
  const mod = load(mocks);
  const resolved = await mod.resolveMangaOpen({ id: "stale", title: "Akuma" });
  assert.deepEqual(resolved, { id: "other~1", title: "Akuma", cover: undefined });
  assert.equal(mocks.streamCalls, 1);
  assert.equal(mocks.everywhereCalls, 1);
});

test("no confident match resolves to null rather than a wrong entry", async () => {
  const mocks = freshMocks({
    library: [{ id: "a~1", title: "Something Else" }],
    everywhere: [{ id: "b~1", title: "Another Thing" }],
  });
  const mod = load(mocks);
  assert.equal(await mod.resolveMangaOpen({ id: "stale", title: "Akuma" }), null);
});

test("the alt title is tried when the primary title does not match", async () => {
  const mocks = freshMocks({ library: [{ id: "a~1", title: "Jujutsu Kaisen" }] });
  const mod = load(mocks);
  const resolved = await mod.resolveMangaOpen({
    id: "stale",
    title: "呪術廻戦",
    altTitle: "Jujutsu Kaisen",
  });
  assert.deepEqual(resolved, { id: "a~1", title: "Jujutsu Kaisen", cover: undefined });
});

test("a source that can't be asked for a moment keeps its title (BUG 333)", async () => {
  const other = { id: "b::9", title: "Akuma" };
  const kept = { id: "a::1", title: "Akuma", kept: true };
  for (const text of [
    "Manga source timed out",
    "Couldn't reach MangaDex. Check your connection.",
    "MangaDex is asking for a short break. Try again in a minute.",
    "MangaDex answered with an error (500).",
  ]) {
    const mocks = freshMocks({
      detailError: new Error(text),
      library: [other],
      everywhere: [other],
    });
    assert.deepEqual(await load(mocks).resolveMangaOpen({ id: "a::1", title: "Akuma" }), kept);
    assert.equal(mocks.streamCalls + mocks.everywhereCalls, 0);
  }
  // No reason given: only its own source is asked for the title.
  const asked: string[] = [];
  const unclear = freshMocks({
    detailError: new Error("suwayomi_graphql_error"),
    library: [other],
    everywhere: [other],
    asked,
  });
  assert.deepEqual(await load(unclear).resolveMangaOpen({ id: "a::1", title: "Akuma" }), kept);
  assert.deepEqual(asked, ["a"]);
  unclear.library = [other, { id: "a::2", title: "Akuma" }];
  assert.equal((await load(unclear).resolveMangaOpen({ id: "a::1", title: "Akuma" })).id, "a::2");
});

test("a title its source no longer has is still looked for elsewhere", async () => {
  const mocks = freshMocks({
    detailError: new Error("MangaDex no longer has this title."),
    library: [{ id: "b::9", title: "Akuma" }],
  });
  const resolved = await load(mocks).resolveMangaOpen({ id: "a::1", title: "Akuma" });
  assert.deepEqual(resolved, { id: "b::9", title: "Akuma", cover: undefined });
});

test("a page that isn't there is looked for elsewhere, also when the extension trips over it", async () => {
  const mocks = freshMocks({
    detailError: Object.assign(new Error("HTTP 404"), {}),
    asked: [],
    library: [],
    everywhere: [{ id: "b::9", title: "Akuma" }],
  });
  const found = await load(mocks).resolveMangaOpen({ id: "a::1", title: "Akuma" });
  assert.equal(found.id, "b::9");
});

test("a page the extension can't read keeps the favorite where it is; only a missing one moves it", async () => {
  for (const [status, id] of [
    [200, "a::1"],
    [404, "b::9"],
    [410, "b::9"],
    [400, "a::1"],
  ] as const) {
    const watch = new sourceFailure.RequestWatch();
    const detailError = await watch
      .run(async () => {
        watch.answered(status);
        throw new TypeError("Cannot read properties of null");
      }, "refused")
      .catch((error: Error) => error);
    const mocks = freshMocks({
      detailError,
      asked: [],
      library: [],
      everywhere: [{ id: "b::9", title: "Akuma" }],
    });
    const found = await load(mocks).resolveMangaOpen({ id: "a::1", title: "Akuma" });
    assert.equal(found.id, id, `after ${status}`);
    assert.equal(found.kept, id === "a::1" ? true : undefined);
  }
});

test("a kept entry opens with the source it was saved in, not the one chosen now", () => {
  for (const file of [
    "manga/use-open-title.ts",
    "library/manga-fav-card.tsx",
    "library/list-detail.tsx",
  ])
    assert.match(
      readFileSync(new URL(`../src/views/${file}`, import.meta.url), "utf8"),
      /if \(resolved\.kept\) \{\s+openManga\(resolved\.id\);/,
      file,
    );
});
