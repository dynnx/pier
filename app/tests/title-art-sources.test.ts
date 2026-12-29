import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArtPart, ArtTarget } from "../src/lib/title-art-sources";

const { findTitleArt, languagesOf, showing } = await import("../src/lib/title-art-sources");

const answers = (table: Record<string, unknown>) => {
  const asked: string[] = [];
  return {
    asked,
    json: async (url: string) => {
      asked.push(url);
      const hit = Object.entries(table).find(([part]) => url.includes(part));
      if (!hit) throw new Error("offline");
      return hit[1];
    },
  };
};

const none = {
  tmdb: async () => null,
  fanart: async () => null,
  tvdb: async () => null,
  tvdbId: async () => null,
  tmdbId: async () => null,
  imdbId: async () => null,
  animeIds: async () => ({}),
  anilist: async () => null,
};
const keys = { tmdb: "k", fanart: "", tvdb: "" };

async function all(target: ArtTarget, deps: object, use = keys) {
  const parts: ArtPart[] = [];
  const answer = await findTitleArt(target, use, (part) => void parts.push(part), {
    ...none,
    json: async () => {
      throw new Error("offline");
    },
    ...deps,
  });
  return { ...answer, picks: parts.flatMap((part) => part.picks) };
}

const film: ArtTarget = { id: "tmdb:movie:7", ids: ["tmdb:movie:7"], kind: "movie", title: "Film" };

test("a film gets every poster, background and logo with its language", async () => {
  const asked: [string, Record<string, string>][] = [];
  const { picks, failed } = await all(film, {
    tmdb: async (_key: string, path: string, params: Record<string, string>) => {
      asked.push([path, params]);
      return {
        posters: [
          { file_path: "/a.jpg", iso_639_1: "de" },
          { file_path: "/b.jpg", iso_639_1: null },
        ],
        backdrops: [{ file_path: "/c.jpg", iso_639_1: null }],
        logos: [{ file_path: "/d.png", iso_639_1: "en" }, { file_path: "/d.svg" }],
      };
    },
  });
  assert.equal(asked[0][0], "movie/7/images");
  // Asked for in every language, not only the one Pier is set to.
  for (const code of ["ja", "tr", "null"])
    assert.ok(asked[0][1].include_image_language.split(",").includes(code));
  assert.deepEqual(
    picks.map((p) => [p.field, p.lang, p.url.split("/").pop()]),
    [
      ["poster", "de", "a.jpg"],
      ["poster", null, "b.jpg"],
      ["backdrop", null, "c.jpg"],
      ["logo", "en", "d.png"],
    ],
  );
  assert.equal(failed, false);
});

test("a source that is down says so, and the others still show", async () => {
  const { picks, failed } = await all(
    { ...film, imdbId: "tt7" },
    {
      fanart: async () => ({
        movieposter: [{ url: "https://assets.fanart.tv/p.jpg", lang: "00" }],
      }),
    },
    { ...keys, fanart: "f" },
  );
  assert.equal(failed, true);
  assert.ok(picks.some((p) => p.url === "https://assets.fanart.tv/p.jpg" && p.lang === null));
  // The free pictures by IMDb number need no key and no answer.
  assert.ok(picks.some((p) => p.url.includes("metahub.space/poster/") && p.url.includes("tt7")));
});

test("a title whose number can't be looked up counts as not reached", async () => {
  const { failed } = await all({ id: "tt7", ids: ["tt7"], kind: "movie", title: "Film" }, {});
  assert.equal(failed, true);
});

test("without any key the free sources are enough", async () => {
  const { picks, failed } = await all(
    { id: "tt7", ids: ["tt7"], kind: "movie", title: "Film" },
    {},
    { tmdb: "", fanart: "", tvdb: "" },
  );
  assert.equal(failed, false);
  assert.deepEqual(new Set(picks.map((p) => p.field)), new Set(["poster", "backdrop", "logo"]));
});

test("a title is known by its other numbers too, except an anime that shares one", async () => {
  const deps = {
    imdbId: async () => "tt7",
    tmdbId: async () => "tmdb:tv:7",
    animeIds: async (id: string) => (id.startsWith("kitsu") ? { imdb: "tt7" } : {}),
  };
  assert.deepEqual((await all(film, deps)).ids, ["tt7", "tmdb:movie:7"]);
  const anime: ArtTarget = { id: "kitsu:3", ids: ["kitsu:3"], kind: "anime", title: "Anime" };
  assert.deepEqual((await all(anime, deps)).ids, []);
});

test("a season shows the posters of that season", async () => {
  const paths: string[] = [];
  const { picks } = await all(
    { id: "tmdb:tv:9", ids: ["tmdb:tv:9"], kind: "series", title: "Show", season: 2 },
    {
      tmdb: async (_key: string, path: string) => {
        paths.push(path);
        return { posters: [{ file_path: "/s2.jpg", iso_639_1: "en" }] };
      },
    },
  );
  assert.deepEqual(paths, ["tv/9/season/2/images"]);
  assert.deepEqual(
    picks.map((p) => p.field),
    ["poster"],
  );
});

test("manga shows the covers of every volume, and only of the title with that name", async () => {
  const id = "11111111-2222-3333-4444-555555555555";
  const net = answers({
    "/manga?": {
      data: [
        { id: "99999999-2222-3333-4444-555555555555", attributes: { title: { en: "Other" } } },
        { id, attributes: { title: { en: "My Manga" }, altTitles: [] } },
      ],
    },
    "/cover?": {
      data: [
        { attributes: { fileName: "one.jpg", locale: "ja", volume: "1" } },
        { attributes: { fileName: "../x.jpg", locale: "ja", volume: "2" } },
      ],
    },
  });
  const manga: ArtTarget = { id: "src::5", ids: ["src::5"], kind: "manga", title: "My Manga" };
  const { picks } = await all(manga, { json: net.json });
  assert.equal(net.asked.length, 2);
  assert.ok(net.asked[1].includes(id));
  assert.deepEqual(
    picks.map((p) => [p.url, p.lang, p.volume]),
    [[`https://uploads.mangadex.org/covers/${id}/one.jpg.512.jpg`, "ja", "1"]],
  );
  // Files of a person's own are never named to anybody.
  const quiet = answers({});
  const own = await all({ ...manga, quiet: true }, { json: quiet.json });
  assert.deepEqual([own.picks, own.failed, quiet.asked], [[], false, []]);
});

test("a child only gets covers of a manga that is marked as fine for everybody", async () => {
  const id = "11111111-2222-3333-4444-555555555555";
  const manga: ArtTarget = {
    id: `src::${id}`,
    ids: [`src::${id}`],
    kind: "manga",
    title: "M",
    child: true,
  };
  for (const [contentRating, count] of [
    ["suggestive", 0],
    ["safe", 1],
  ] as const) {
    const net = answers({
      [`/manga/${id}`]: { data: { attributes: { contentRating } } },
      "/cover?": { data: [{ attributes: { fileName: "one.jpg", locale: "ja" } }] },
    });
    assert.equal((await all(manga, { json: net.json })).picks.length, count);
  }
});

test("a book shows the covers of its editions", async () => {
  const net = answers({
    "/works/OL1W/editions.json": {
      entries: [
        { covers: [12, -1], languages: [{ key: "/languages/fre" }] },
        { covers: [12, 13] },
        {},
      ],
    },
  });
  const book: ArtTarget = {
    id: "ebook:x",
    ids: ["ebook:x"],
    kind: "book",
    title: "Book",
    work: "OL1W",
  };
  const { picks } = await all(book, { json: net.json });
  assert.deepEqual(
    picks.map((p) => [p.url, p.lang]),
    [
      ["https://covers.openlibrary.org/b/id/12-L.jpg", "fr"],
      ["https://covers.openlibrary.org/b/id/13-L.jpg", undefined],
    ],
  );
});

test("languages come with the most first, and the filter keeps what it says", () => {
  const pick = (lang: string | null | undefined, n: number) => ({
    field: "poster" as const,
    url: `https://x.y/${n}`,
    source: "TMDB",
    lang,
  });
  const picks = [pick("en", 1), pick("ja", 2), pick("en", 3), pick(null, 4), pick(undefined, 5)];
  assert.deepEqual(languagesOf(picks, "de"), ["en", "ja"]);
  assert.deepEqual(languagesOf(picks, "ja"), ["ja", "en"]);
  assert.equal(showing(picks, "all").length, 5);
  assert.deepEqual(
    showing(picks, "none").map((p) => p.url),
    ["https://x.y/4"],
  );
  assert.equal(showing(picks, "en").length, 2);
});
