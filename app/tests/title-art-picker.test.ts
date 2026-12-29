import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { bookArtTarget, mangaArtTarget, videoArtTarget } =
  await import("../src/lib/title-art-picker");
const { acceptable, fitted, smallCopy } = await import("../src/lib/title-picture-import");
const { SMALL_MAX } = await import("../src/lib/title-pictures");

test("only titles with pictures of their own can be changed", () => {
  assert.equal(videoArtTarget({ id: "live:1", type: "channel", name: "x" }), null);
  assert.equal(videoArtTarget({ id: "", type: "movie" }), null);
  const film = videoArtTarget(
    { id: "tmdb:movie:1", type: "movie", name: "F", poster: "p" },
    { imdbId: "tt1" },
  )!;
  assert.deepEqual(
    [film.ids, film.kind, film.original?.poster],
    [["tmdb:movie:1", "tt1"], "movie", "p"],
  );
  // Three seasons of an anime have three numbers there and one number at IMDb.
  const anime = videoArtTarget({ id: "kitsu:1", type: "series" }, { imdbId: "tt1" })!;
  assert.deepEqual([anime.ids, anime.kind], [["kitsu:1"], "anime"]);
});

test("a manga is kept under every name but a bare number", () => {
  const manga = mangaArtTarget({ title: "M" }, "12", "src::12", undefined, "src::12");
  assert.deepEqual([manga.id, manga.ids], ["src::12", ["src::12"]]);
});

test("a book asks for its work, whatever way that is written", () => {
  const work = (more: object) => bookArtTarget({ id: "x", title: "B", ...more }).work;
  assert.equal(work({ openLibraryId: "OL2M", openLibraryWork: "/works/OL1W" }), "OL1W");
  assert.equal(work({ openLibraryId: "OL2M" }), undefined);
  assert.equal(bookArtTarget({ id: "x", title: "B" }).id, "ebook:x");
});

test("an own picture shrinks until it can travel, and is never made larger", () => {
  assert.deepEqual(fitted(4000, 6000, [800, 1200]), [800, 1200]);
  assert.deepEqual(fitted(100, 50, [800, 1200]), [100, 50]);
  assert.deepEqual(fitted(9000, 1, [800, 1200]), [800, 1]);
  const tried: number[] = [];
  const copy = smallCopy("poster", 3000, 4500, ([w]) => {
    tried.push(w);
    return `data:image/jpeg;base64,${"A".repeat(w * 300)}`;
  })!;
  assert.ok(copy.length <= SMALL_MAX && tried.length > 1 && tried[0] === 300);
  assert.equal(
    smallCopy("logo", 9, 9, () => `data:image/png;base64,${"A".repeat(SMALL_MAX)}`),
    null,
  );
});

test("a file that is no picture, or a huge one, is refused", () => {
  assert.equal(acceptable({ type: "image/svg+xml", size: 9 }), "type");
  assert.equal(acceptable({ type: "image/png", size: 30_000_000 }), "size");
  assert.equal(acceptable({ type: "image/png", size: 9 }), null);
});
