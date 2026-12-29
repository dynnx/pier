import "./_localstorage-stub";
import assert from "node:assert/strict";
import test from "node:test";
import { applyHomeRowCustomization, resetHomeRows } from "../src/lib/home-customization.ts";
import { dropHomeRepeats, FINISHED_ROW, orderHomeDefaults } from "../src/lib/home-defaults.ts";
import {
  finishedThings,
  inTurns,
  leftToRead,
  leftToWatch,
  type FinishedInput,
  type NextRead,
} from "../src/lib/home-finished.ts";
import { tileCustomization } from "../src/lib/home-tiles.ts";
import type { LibraryItem } from "../src/lib/stremio.ts";
import type { HomeRow } from "../src/views/home/home-types.ts";

const NOW = Date.parse("2026-06-10T12:00:00Z");
const day = (n: number) => new Date(NOW - n * 864e5).toISOString();
const film = (id: string, days: number, share: number, more: Partial<LibraryItem> = {}) =>
  ({
    _id: id,
    type: "movie",
    name: `Film ${id}`,
    removed: false,
    temp: false,
    _mtime: day(days),
    state: { timeOffset: share * 1000, duration: 1000, lastWatched: day(days) },
    ...more,
  }) as LibraryItem;
const input = (more: Partial<FinishedInput>): FinishedInput => ({
  library: [],
  watching: [],
  ticked: [],
  played: [],
  manga: [],
  books: [],
  disliked: new Set(),
  now: NOW,
  ...more,
});
const ids = (things: { id: string }[]) => things.map((thing) => thing.id);
const read = (id: string, name = id, kind: NextRead["kind"] = "manga"): NextRead => ({
  id,
  name,
  kind,
});
const meta = (id: string, name = id, more = {}) => ({ id, name, type: "movie" as const, ...more });

test("only what was really finished counts, the newest first, whatever it is", () => {
  const things = finishedThings(
    input({
      library: [film("tt1", 5, 1), film("tt2", 1, 0.4), film("tt3", 2, 0.99)],
      manga: [
        { id: "m1", title: "Done", titleStatus: "completed", updatedAt: Date.parse(day(3)) },
        { id: "m2", title: "Caught up", titleStatus: "caught-up", updatedAt: NOW },
        { id: "m3", title: "One chapter", completed: true, updatedAt: NOW },
      ] as FinishedInput["manga"],
      books: [
        { ebook: { id: "b1", title: "Read" }, resume: { bookProgress: 100, updatedAt: NOW } },
        { ebook: { id: "b2", title: "Halfway" }, resume: { bookProgress: 60, updatedAt: NOW } },
      ] as FinishedInput["books"],
    }),
  );
  assert.deepEqual(ids(things), ["b1", "tt3", "m1", "tt1"]);
});

test("nothing still in Continue Watching, taken off, or disliked starts the row", () => {
  const things = finishedThings(
    input({
      library: [
        film("tt1", 1, 1),
        film("tt2", 2, 1, { removed: true }),
        film("tt3", 3, 1),
        film("tt4", 4, 1, { name: "Again" }),
        film("tt5", 5, 1),
      ],
      watching: [film("tt1", 1, 0.2), film("tmdb:movie:4", 1, 0.2, { name: "again" })],
      disliked: new Set(["tt3"]),
    }),
  );
  assert.deepEqual(ids(things), ["tt5"]);
});

test("a film finished here counts by its tick, once, and a wrong clock does not pin a title", () => {
  const things = finishedThings(
    input({
      library: [film("tt1", 4, 1), film("tt8", -4000, 1)],
      played: [
        { id: "tt1", name: "Film tt1", at: NOW - 1000, watched: true },
        { id: "tt9", name: "Only started", at: NOW, watched: false },
        { id: "https://x/y", name: "Direct stream", at: NOW, watched: true },
      ],
    }),
  );
  assert.deepEqual(ids(things), ["tt1", "tt8"]);
  assert.equal(things[0].at, NOW - 1000);
});

test("shows are only candidates: every one still has to be checked", () => {
  const show = film("tt5", 1, 1, { type: "series", name: "Show" });
  const [thing] = finishedThings(input({ library: [show], ticked: [show] }));
  assert.equal(thing.kind, "show");
  assert.equal(thing.item, show);
  assert.equal(finishedThings(input({ library: [show], watching: [show] })).length, 0);
});

test("next to watch: no doubles, nothing owned, nothing adult, nothing the person said no to", () => {
  const left = leftToWatch(
    [
      ...[meta("tt1"), meta("tt2", "Twice"), meta("tt3", "twice!"), meta("tt4")],
      ...[meta("tt5", "X", { adult: true }), meta("tmdb:movie:6", "Mine")],
    ],
    [film("tt4", 1, 0.5), film("tt6", 1, 0.5, { name: "Mine" })],
    (m) => m.id === "tt1",
  );
  assert.deepEqual(ids(left), ["tt2"]);
});

test("next to read: no doubles and nothing already begun, a manga and a book may share a name", () => {
  const left = leftToRead(
    [
      ...[read("al::1", "One"), read("al::2", "Two"), read("b1", "One", "book")],
      ...[read("al::3", "ONE!"), read("al::4", "Begun")],
    ],
    [
      { id: "src::9", name: "begun" },
      { id: "al::2", name: "Other name" },
    ],
  );
  assert.deepEqual(ids(left), ["al::1", "b1"]);
});

test("reading stands between the posters, and first after something read", () => {
  const watch = ["a", "b", "c", "d", "e"];
  assert.deepEqual(inTurns(watch, ["1", "2"], false), ["a", "b", "1", "c", "d", "2", "e"]);
  assert.deepEqual(inTurns(watch, ["1", "2"], true), ["1", "a", "2", "b", "c", "d", "e"]);
  assert.deepEqual(inTurns([], ["1"], false), ["1"]);
});

const row = (key: string, metas: HomeRow["metas"] = [], more: Partial<HomeRow> = {}): HomeRow => ({
  key,
  type: "movie",
  name: key,
  metas,
  page: 1,
  hasMore: false,
  ...more,
});

test("the row stands under 'Because you watched', and at the end of an order saved before it", () => {
  const rows = ["tmdb-popular-movies", FINISHED_ROW, "because-you-watched"].map((key) => row(key));
  assert.deepEqual(
    orderHomeDefaults(rows).map((r) => r.key),
    ["because-you-watched", FINISHED_ROW, "tmdb-popular-movies"],
  );
  const old = { ...resetHomeRows(), order: ["tmdb-popular-movies"] };
  assert.deepEqual(
    applyHomeRowCustomization([row(FINISHED_ROW), row("tmdb-popular-movies")], old).map(
      (r) => r.key,
    ),
    ["tmdb-popular-movies", FINISHED_ROW],
  );
  const off = { ...old, hidden: [FINISHED_ROW] };
  assert.equal(applyHomeRowCustomization([row(FINISHED_ROW)], off).length, 0);
});

test("what a row above already shows is left out, and reading keeps the row alive", () => {
  const films = Array.from({ length: 6 }, (_, i) => meta(`t${i}`));
  const above = row("because-you-watched", films, { noDedup: true });
  const more = { noDedup: true, reads: [read("al::1"), read("al::2"), read("al::3")] };
  const shown = dropHomeRepeats(
    [above, row(FINISHED_ROW, [...films, meta("new")], more)],
    resetHomeRows(),
  );
  assert.deepEqual(ids(shown[1].metas), ["new"]);
  assert.equal(
    dropHomeRepeats([above, row(FINISHED_ROW, films, { noDedup: true })], resetHomeRows()).length,
    1,
  );
});

test("on a Home of tiles the row loads only when a tile asks for it", () => {
  const saved = resetHomeRows();
  assert.ok(tileCustomization(saved, []).hidden.includes(FINISHED_ROW));
  const tile = { id: "1", kind: "row" as const, source: FINISHED_ROW, size: "full" as const };
  assert.ok(!tileCustomization(saved, [tile]).hidden.includes(FINISHED_ROW));
});

test("a show that was only saved never takes the place of something finished", () => {
  const saved = { timeOffset: 0, duration: 0 };
  const item = (state: object) => ({
    ...{ _id: "tt1", name: "Saved", type: "series", removed: false, temp: false },
    ...{ _ctime: "2026-12-01", _mtime: "2026-12-01", state },
  });
  const kinds = (state: object) =>
    finishedThings({
      ...{ library: [item(state)] as any, watching: [], ticked: [], played: [], manga: [] },
      ...{ books: [], disliked: new Set<string>(), now: Date.parse("2026-12-02") },
    }).length;
  assert.equal(kinds(saved), 0);
  assert.equal(kinds({ ...saved, video_id: "tt1:1:1" }), 1);
});
