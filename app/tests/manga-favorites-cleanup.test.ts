import assert from "node:assert/strict";
import test from "node:test";
import { dedupeMangaFavorites, type FavoriteEntry } from "../src/lib/manga/favorites-cleanup.ts";

const live = new Set(["live-source", "other-live"]);

const entry = (patch: Partial<FavoriteEntry> & { id: string; title: string }): FavoriteEntry => ({
  addedAt: 0,
  ...patch,
});

test("collapses same-title entries with the same cover and keeps the live source", () => {
  const out = dedupeMangaFavorites(
    [
      entry({
        id: "gone::one-piece",
        sourceId: "gone",
        title: "One Piece",
        cover: "https://cdn.test/one-piece.jpg",
        addedAt: 9,
      }),
      entry({
        id: "live-source::one-piece",
        sourceId: "live-source",
        title: "One Piece",
        cover: "https://cdn.test/one-piece.jpg",
        addedAt: 1,
      }),
    ],
    live,
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].id, "live-source::one-piece");
});

test("collapses same-title entries with a matching alt title and fills a missing cover", () => {
  const out = dedupeMangaFavorites(
    [
      entry({
        id: "live-source::x",
        sourceId: "live-source",
        title: "X",
        altTitle: "エックス",
        addedAt: 1,
      }),
      entry({
        id: "other-live::x",
        sourceId: "other-live",
        title: "X",
        altTitle: "エックス",
        cover: "cover.jpg",
        addedAt: 5,
      }),
    ],
    live,
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].addedAt, 5);
  assert.equal(out[0].cover, "cover.jpg");
});

test("collapses raw and qualified ids from the same source", () => {
  const out = dedupeMangaFavorites(
    [
      entry({ id: "live-source::y", sourceId: "live-source", title: "Y", addedAt: 1 }),
      entry({ id: "y", sourceId: "live-source", title: "Y", addedAt: 9 }),
    ],
    live,
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].addedAt, 9);
});

test("two different works with the same name stay separate", () => {
  const out = dedupeMangaFavorites(
    [
      entry({ id: "a::monster", sourceId: "gone-a", title: "Monster", cover: "a.jpg", addedAt: 1 }),
      entry({ id: "b::monster", sourceId: "gone-b", title: "Monster", cover: "b.jpg", addedAt: 2 }),
    ],
    live,
  );
  assert.equal(out.length, 2);
});

test("a same-title entry without a second identity signal is left alone", () => {
  const out = dedupeMangaFavorites(
    [
      entry({ id: "live-source::y", title: "Y", addedAt: 1 }),
      entry({ id: "gone::y", sourceId: "gone", title: "Y", addedAt: 9 }),
    ],
    live,
  );
  assert.equal(out.length, 2);
});

test("keeps different titles and untitled entries separate", () => {
  const out = dedupeMangaFavorites(
    [
      entry({ id: "a", title: "One Piece" }),
      entry({ id: "b", title: "Naruto" }),
      entry({ id: "c", title: "" }),
      entry({ id: "d", title: "" }),
    ],
    live,
  );
  assert.equal(out.length, 4);
});

test("two titles with the same name in one source both stay (BUG 334)", () => {
  const colored = [
    entry({
      id: "mangadex::1",
      sourceId: "mangadex",
      title: "One Piece",
      altTitle: "ワンピース",
      cover: "same.jpg",
      addedAt: 1,
    }),
    entry({
      id: "mangadex::2",
      sourceId: "mangadex",
      title: "One Piece (Official Colored)",
      altTitle: "ワンピース",
      cover: "same.jpg",
      addedAt: 2,
    }),
  ];
  assert.equal(dedupeMangaFavorites(colored, live).length, 2);
  const byNumber = [
    entry({ id: "al::1", title: "Monster" }),
    entry({ id: "al::2", title: "Monster" }),
  ];
  assert.equal(dedupeMangaFavorites(byNumber, live).length, 2);
  // Saved while all sources were picked: the id says where it is from.
  const all = [
    entry({ id: "a::1", sourceId: "all", title: "Monster" }),
    entry({ id: "b::1", sourceId: "all", title: "Monster" }),
  ];
  assert.equal(dedupeMangaFavorites(all, live).length, 2);
  // A copy in another source may be either of them: it joins neither, in any order.
  const copy = entry({
    id: "live-source::1",
    sourceId: "live-source",
    title: "One Piece",
    cover: "same.jpg",
  });
  for (const list of [
    [copy, ...colored],
    [colored[0], copy, colored[1]],
    [...colored, copy],
  ])
    assert.equal(dedupeMangaFavorites(list, live).length, 3);
});

test("the next start finds nothing more to join (BUG 334)", () => {
  let seed = 7;
  const pick = (count: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % count;
  };
  for (let round = 0; round < 4000; round += 1) {
    const list = Array.from({ length: 2 + pick(5) }, (_, at) => {
      const source = ["a", "b", "live-source"][pick(3)];
      const number = String(1 + pick(2));
      return entry({
        id: pick(4) ? `${source}::${number}` : number,
        sourceId: pick(3) ? source : undefined,
        title: "Monster",
        cover: ["", "x.jpg", "y.jpg"][pick(3)],
        altTitle: ["", "Monsuta", "Kaibutsu"][pick(3)],
        addedAt: at,
      });
    });
    const once = dedupeMangaFavorites(list, live);
    assert.deepEqual(dedupeMangaFavorites(once, live), once, JSON.stringify(list));
    // Never fewer than one source holds different titles.
    for (const owner of ["a", "b", "live-source"]) {
      const own = list.filter((item) => (item.sourceId ?? item.id.split("::")[0]) === owner);
      const numbers = new Set(own.map((item) => item.id.split("::").pop()));
      assert.ok(once.length >= numbers.size, JSON.stringify(list));
    }
  }
});
