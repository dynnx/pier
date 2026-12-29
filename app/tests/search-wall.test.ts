import assert from "node:assert/strict";
import test from "node:test";
import {
  appendTiles,
  calmWall,
  columnsFor,
  didYouMean,
  escapeStep,
  fillWall,
  interleave,
  libraryMatches,
  mosaic,
  stepResults,
  wallColumns,
  unsureIds,
  wallPool,
  type Stand,
  type WallTitle,
} from "../src/lib/search-wall.ts";
import { loadedTitles, noteLoadedTitles } from "../src/lib/loaded-titles.ts";

const title = (n: number | string, more: Partial<WallTitle> = {}): WallTitle => ({
  id: `t${n}`,
  kind: "title",
  name: `Title ${n}`,
  poster: `p${n}`,
  wide: `w${n}`,
  ...more,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => title(i));

test("the wall leaves out what this person may not see, and doubles", () => {
  const pool = wallPool(
    [
      [title(1), title(2, { name: "Bad" })],
      [title(1), title("other-id", { name: "title 1" }), title(3)],
      [title("m", { kind: "manga", name: "Title 1" })],
      [title("bare", { poster: undefined, wide: undefined })],
    ],
    (one) => one.name !== "Bad",
    true,
  );
  assert.deepEqual(
    pool.map((one) => one.id),
    ["t1", "t3", "tm", "tbare"],
  );
});

test("wall columns cover every window, from 1280x800 to 2560x1440", () => {
  for (const [w, h] of [
    [1060, 800],
    [1384, 1000],
    [2340, 1440],
    [320, 600],
  ]) {
    const columns = wallColumns(w, h);
    const last = columns.at(-1)!;
    assert.ok(last.x + last.width >= w, `${w}: reaches the right edge`);
    for (const one of columns) {
      assert.ok(one.y <= 0, "starts above the top");
      const bottom = one.y + one.slots.reduce((sum, s) => sum + s.height + 14, 0);
      // The slow drift moves a column by at most 40 px.
      assert.ok(bottom - 40 >= h, `${w}: a column ends at ${bottom}`);
    }
  }
});

test("a filled place never changes; late titles only take empty places", () => {
  const columns = wallColumns(1384, 1000);
  const first = fillWall([], columns, many(5), false);
  assert.equal(first.filter(Boolean).length, 5);
  const later = fillWall(first, columns, [title("late"), ...many(5), title("x")], false);
  first.forEach((one, i) => one && assert.equal(later[i], one, `place ${i}`));
  assert.equal(later.filter(Boolean).length, 7);
  assert.equal(later.length, columns.flatMap((c) => c.slots).length);
});

test("posters go in tall places and wide pictures in wide ones", () => {
  const columns = wallColumns(1384, 1000);
  const slots = columns.flatMap((c) => c.slots);
  const flat = many(4).map((one) => ({ ...one, wide: undefined }));
  const filled = fillWall([], columns, flat, false);
  filled.forEach((one, i) => one && assert.notEqual(slots[i].shape, "wide"));
});

test("a few titles are not repeated; a good number fills the wall, never side by side", () => {
  const columns = wallColumns(1384, 1000);
  assert.equal(fillWall([], columns, many(6), true).filter(Boolean).length, 6);
  const full = fillWall([], columns, many(24), true);
  assert.ok(full.every(Boolean), "no empty place");
  let at = 0;
  let before: string[] = [];
  for (const column of columns) {
    const ids = column.slots.map(() => full[at++]!.id);
    assert.equal(new Set(ids).size, ids.length, "twice in one column");
    assert.ok(!ids.some((id) => before.includes(id)), "twice in neighbouring columns");
    before = ids;
  }
});

test("the library answers a search by the start of its words, the closest name first", () => {
  const pool = ["The Lantern Makers", "Atlantic", "Lantern", "Lantern Bay", "Amélie"].map((name) =>
    title(name, { name }),
  );
  const names = (q: string) => libraryMatches(q, pool).map((one) => one.name);
  assert.deepEqual(names("lantern"), ["Lantern", "Lantern Bay", "The Lantern Makers"]);
  assert.deepEqual(names("bay lan"), ["Lantern Bay"]);
  assert.deepEqual(names("amelie"), ["Amélie"]);
  assert.deepEqual(names("  "), []);
  assert.deepEqual(names("zzz"), []);
  assert.equal(libraryMatches("title", many(20)).length, 6);
});

test("a typing mistake finds the title that was meant, a different word does not", () => {
  const pool = ["Lantern Bay", "The Lantern Makers", "Red Valley", "Up", "鬼滅の刃"].map((name) =>
    title(name, { name }),
  );
  const names = (q: string) => didYouMean(q, pool).map((one) => one.name);
  assert.equal(names("lantren bya")[0], "Lantern Bay");
  assert.equal(names("lantrn")[0], "Lantern Bay");
  assert.equal(names("red vally")[0], "Red Valley");
  assert.deepEqual(names("qqqqqqq"), []);
  assert.deepEqual(names("it"), []);
  assert.deepEqual(names("鬼滅の刄"), ["鬼滅の刃"]);
});

test("Escape goes one step back: a page, then the words, then Search itself", () => {
  assert.equal(escapeStep({ depth: 2, query: "x" }), "back");
  assert.equal(escapeStep({ depth: 0, query: "x" }), "clear");
  assert.equal(escapeStep({ depth: 0, query: "" }), "close");
});

test("the wall stands still on a slow computer or when motion is off", () => {
  assert.equal(calmWall({ cores: 8, memory: 8 }), false);
  assert.equal(calmWall({ cores: 2, memory: 8 }), true);
  assert.equal(calmWall({ cores: 8, memory: 2 }), true);
  assert.equal(calmWall({ cores: 8, saveData: true }), true);
  assert.equal(calmWall({ cores: 8, reduced: true }), true);
  assert.equal(calmWall({}), false);
});

test("results take turns by kind", () => {
  assert.deepEqual(
    interleave([
      ["m1", "m2", "m3", "m4"],
      ["s1"],
      [],
      ["a1", "a2"],
    ]),
    ["m1", "s1", "a1", "m2", "a2", "m3", "m4"],
  );
});

type Tile = { key: string; shape: "poster" | "square" | "wide"; name?: string };
const tiles = (...keys: string[]): Tile[] =>
  keys.map((key, i) => ({ key, shape: (["poster", "wide", "square"] as const)[i % 3] }));

test("a tile keeps its place when more results come, change or go", () => {
  const first = appendTiles<Tile>([], tiles("a", "b", "c"));
  const later = appendTiles(first, [
    { key: "z", shape: "poster" },
    { key: "c", shape: "poster", name: "new name" },
    { key: "a", shape: "square" },
  ]);
  assert.deepEqual(
    later.map((one) => one.key),
    ["a", "b", "c", "z"],
  );
  assert.deepEqual(
    later.map((one) => one.shape),
    ["poster", "wide", "square", "poster"],
  );
  assert.equal(later[2].name, "new name");
  const where = (list: Tile[]) =>
    mosaic(
      1320,
      list.map((one) => one.shape),
      true,
    ).tiles;
  assert.deepEqual(where(later).slice(0, 3), where(first));
});

test("mosaic tiles never lie on each other or outside, at any width", () => {
  for (const width of [340, 700, 1000, 1320, 1616, 2300]) {
    for (const hero of [true, false]) {
      const shapes = Array.from({ length: 60 }, (_, i) =>
        i % 7 === 2 || i % 11 === 0 ? "wide" : i % 5 === 1 ? "square" : "poster",
      ) as Tile["shape"][];
      const made = mosaic(width, shapes, hero);
      const boxes = made.hero ? [made.hero, ...made.tiles] : made.tiles;
      boxes.forEach((a, i) => {
        assert.ok(a.x >= -0.5 && a.x + a.w <= width + 0.5, `${width} outside`);
        assert.ok(a.y + a.h <= made.height + 0.5);
        for (const b of boxes.slice(i + 1))
          assert.ok(
            a.x + a.w <= b.x + 0.5 ||
              b.x + b.w <= a.x + 0.5 ||
              a.y + a.h <= b.y + 0.5 ||
              b.y + b.h <= a.y + 0.5,
            `${width}: two tiles overlap`,
          );
      });
    }
  }
});

test("a few results leave no hole: the last tiles grow, and none of them moves", () => {
  for (const width of [340, 700, 1080, 1320, 1616, 2300]) {
    for (let n = 0; n <= 14; n++) {
      for (const kind of [["poster"], ["wide"], ["poster", "square", "wide"]] as Tile["shape"][][]) {
        const shapes = Array.from({ length: n }, (_, i) => kind[i % kind.length]);
        const open = mosaic(width, shapes, true);
        const shut = mosaic(width, shapes, true, true);
        const before = [open.hero!, ...open.tiles];
        const boxes = [shut.hero!, ...shut.tiles];
        const what = `${width}, ${n} ${kind.join()}`;
        // With its gap to the right and below, every tile together covers the whole block.
        const covered = boxes.reduce((sum, b) => sum + (b.w + 14) * (b.h + 14), 0);
        const block = (width + 14) * (shut.height + 14);
        assert.ok(Math.abs(covered - block) < block * 0.002, `${what}: a hole`);
        boxes.forEach((a, i) => {
          assert.deepEqual([a.x, a.y], [before[i].x, before[i].y], `${what}: moved`);
          assert.ok(a.w >= before[i].w && a.h >= before[i].h, `${what}: smaller`);
          assert.ok(a.x + a.w <= width + 0.5 && a.y + a.h <= shut.height + 0.5, `${what}: outside`);
          for (const b of boxes.slice(i + 1))
            assert.ok(
              a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 ||
                a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5,
              `${what}: overlap`,
            );
        });
      }
    }
  }
});

test("few titles are larger in a large window, and stay so when more come", () => {
  const some = Array.from({ length: 6 }, () => "poster" as const);
  const large = mosaic(2256, some, true, true, columnsFor(6));
  assert.ok(large.height > 850, String(large.height));
  const more = mosaic(2256, [...some, "poster", "wide"], true, false, columnsFor(6));
  large.tiles.forEach((one, i) => assert.deepEqual([one.x, one.y], [more.tiles[i].x, more.tiles[i].y]));
});

test("a title in the library takes the wide picture of the same one found online", () => {
  const s = step(null, {
    known: [{ ...found("tt1", "dune"), year: "2021" } as Found],
    found: [{ ...found("tmdb1", "dune"), year: "2021", wide: "w.jpg" } as Found],
    top: found("best"),
    ready: true,
  });
  assert.equal((s.tiles[0] as { wide?: string }).wide, "w.jpg");
});

test("a title they are in the middle of stays the best match, with their id and place", () => {
  const mine = { ...found("tt7", "title|orbit"), going: true, ids: ["tmdb9"] } as Found;
  const online = { ...found("tmdb9", "title|orbit"), wide: "w.jpg", year: "2025" } as Found;
  let s = step(null, { known: [mine] });
  s = step(s, { known: [mine], found: [online], top: online, ready: true, done: true });
  assert.equal(s.hero?.key, "tt7");
  assert.equal((s.hero as { wide?: string }).wide, "w.jpg");
  assert.equal(keys(s), "");
  // Nothing says that it is the same one: theirs keeps "Resume", and the other one is there too.
  const unsure = { ...mine, ids: undefined } as Found;
  const other = { ...found("tmdb8", "title|orbit"), year: "1999" } as Found;
  s = step(null, { known: [unsure], found: [online, other], top: online, ready: true, done: true });
  assert.equal(s.hero?.key, "tt7");
  assert.equal(keys(s), "tmdb9 tmdb8");
});

test("titles Home has loaded belong to the profile that loaded them", () => {
  noteLoadedTitles("alex", [{ id: "tt1", type: "movie", name: "One" }]);
  assert.equal(loadedTitles("alex").length, 1);
  assert.deepEqual(loadedTitles("sam"), []);
  noteLoadedTitles("sam", []);
  assert.deepEqual(loadedTitles("alex"), []);
});

type Found = Tile & { twin: string };
const found = (key: string, twin = key): Found => ({ key, twin, shape: "poster" });
const step = (before: Stand<Found> | null, more: Partial<Parameters<typeof stepResults<Found>>[1]>) =>
  stepResults<Found>(before, {
    scope: "dune",
    known: [],
    found: [],
    top: null,
    ready: false,
    done: false,
    held: false,
    ...more,
  });
const keys = (stand: Stand<Found>) => stand.tiles.map((one) => one.key).join(" ");

test("their own titles show at once, the best one large, the rest follows behind them", () => {
  const known = [found("mine", "dune"), found("also")];
  let s = step(null, { known, found: [found("a")] });
  assert.equal(s.hero?.key, "mine");
  assert.equal(keys(s), "also");
  s = step(s, { known, found: [found("a"), found("tmdb", "dune")], ready: true });
  assert.equal(keys(s), "also a", "the same title online is not a second tile");
  s = step(s, { known, found: [found("b"), found("a")], done: true });
  assert.equal(keys(s), "also a b");
  assert.equal(s.hero?.key, "mine");
  s = step(s, { known, found: [found("b"), found("a")], top: found("best"), done: true });
  assert.equal(s.hero?.key, "best");
  assert.equal(keys(s), "also a b mine", "it makes room at the end");
});

test("the title in the library and one found online are one tile only when an id or the year says so", () => {
  const dune = (key: string, year?: string, ids?: string[]) => ({ ...found(key, "title|dune"), year, ids }) as Found;
  const both = (mine: Found, online: Found) =>
    keys(step(null, { known: [found("tt0", "other"), mine], found: [online], ready: true }));
  assert.equal(both(dune("tt1"), dune("tmdb1")), "tt1 tmdb1", "nobody knows");
  assert.equal(both(dune("tt1"), dune("tmdb1", "2021")), "tt1 tmdb1", "one year is missing");
  assert.equal(both(dune("tt1", "1984"), dune("tmdb1", "2021")), "tt1 tmdb1", "a remake");
  assert.equal(both(dune("tt1", "2021"), dune("tmdb1", "2021")), "tt1");
  assert.equal(both(dune("tt1", undefined, ["tmdb1"]), dune("tmdb1", "2021")), "tt1");
  assert.equal(both(dune("tt1"), dune("tmdb1", "2021", ["tt1"])), "tt1");
  assert.equal(both(dune("tt1", "2021"), dune("tt2", "2021")), "tt1 tt2", "two of one year");
});

test("only ids that could settle a doubt are asked for, and few of them", () => {
  const one = (key: string, twin: string, year?: string) => ({ ...found(key, twin), year }) as Found;
  const mine = [one("tt1", "title|dune")];
  const online = [one("tmdb:movie:1", "title|dune", "2021"), one("tmdb:movie:2", "title|other")];
  assert.deepEqual(unsureIds(mine, online), ["tmdb:movie:1"]);
  assert.deepEqual(unsureIds([{ ...mine[0], year: "2021" } as Found], online), []);
  const many = Array.from({ length: 40 }, (_, i) => one(`tmdb:movie:${i + 1}`, "title|dune"));
  assert.equal(unsureIds(mine, many).length, 6);
});

test("the best match does not change under the mouse", () => {
  let s = step(null, { found: [found("a"), found("b")], top: found("a"), ready: true });
  assert.equal(keys(s), "b");
  s = step(s, { found: [found("a"), found("b")], top: found("b"), held: true });
  assert.equal(s.hero?.key, "a");
  s = step(s, { found: [found("a"), found("b")], top: found("b") });
  assert.equal(s.hero?.key, "b");
  assert.equal(keys(s), "a", "they change places, and nothing else moves");
});

test("a best match that was a tile already changes places with the large one", () => {
  const known = [found("ferry"), found("bakery")];
  const s = step(null, { known });
  assert.equal(s.hero?.key, "ferry");
  const later = step(s, { known, found: [known[1]], top: known[1], ready: true, done: true });
  assert.equal(later.hero?.key, "bakery");
  assert.equal(keys(later), "ferry");
});

test("without a best match the first result takes its place", () => {
  const s = step(null, { found: [found("a"), found("b")], ready: true, done: true });
  assert.equal(s.hero?.key, "a");
  assert.equal(keys(s), "b");
});

test("the last results stay while the next word is typed", () => {
  const s = step(null, { found: [found("a")], top: found("t"), ready: true });
  const typing = step(s, { scope: "dune p" });
  assert.equal(typing, s);
  const next = step(typing, { scope: "dune p", found: [found("z")], ready: true });
  assert.equal(next.hero?.key, "z");
  assert.equal(keys(next), "");
});

test("a title without any picture gets a place too, for its name", () => {
  const columns = wallColumns(1384, 900);
  const bare: WallTitle = { id: "bare", kind: "title", name: "Bare" };
  const filled = fillWall([], columns, [bare], true);
  assert.equal(filled.filter((one) => one?.id === "bare").length, 1);
});

test("a remake is not taken for the film in the library", () => {
  const old = { ...found("tt1", "title|true|dune"), year: "1984" };
  const online = [
    { ...found("tmdb:1", "title|true|dune"), year: "2021" },
    { ...found("tmdb:2", "title|true|dune"), year: "1984" },
  ];
  const s = step(null, { known: [old], found: online, top: online[0], ready: true });
  assert.deepEqual([s.hero?.key, ...s.tiles.map((one) => one.key)], ["tmdb:1", "tt1"]);
});
