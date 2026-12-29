import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { setTitleArt } = await import("../src/lib/title-art");
const { wallOf, WALL_LEAST, WALL_MOST } = await import("../src/lib/screensaver/wall");
const shelf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `tt${i}`, poster: `https://p.example/${i}.jpg` }));

test("a wall needs enough titles, and an empty library has none", () => {
  assert.deepEqual(wallOf([]), []);
  assert.deepEqual(wallOf(shelf(WALL_LEAST - 1)), []);
  assert.equal(wallOf(shelf(WALL_LEAST)).length, WALL_LEAST);
  assert.deepEqual(wallOf(shelf(20).map(({ id }) => ({ id }))), []);
});

test("of thousands it takes only what fills the screen, each once", () => {
  const wall = wallOf(shelf(5000));
  assert.equal(wall.length, WALL_MOST);
  assert.equal(new Set(wall).size, WALL_MOST);
});

test("it shows the poster chosen for a title", () => {
  const own = "https://image.tmdb.org/t/p/w500/own.jpg";
  setTitleArt(["tt3"], "poster", own);
  const wall = wallOf(shelf(10));
  assert.ok(wall.includes(own));
  assert.ok(!wall.includes("https://p.example/3.jpg"));
});
