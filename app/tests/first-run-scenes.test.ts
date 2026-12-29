// The titles the Pier of setup shows.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const art = await import("../src/components/first-run/art.ts");

test("no big picture is Frieren or Vinland Saga", () => {
  for (const id of Object.keys(art.HERO)) assert.ok(!["tt22248376", "tt10233448"].includes(id), id);
});

test("each title is known and once in its row, and its picture comes from the web", () => {
  for (const row of [art.ANIME, art.MOVIES, art.SHOWS]) {
    assert.ok(row.length > 5);
    assert.equal(new Set(row.map((m) => m.id)).size, row.length);
    for (const m of row) assert.match(m.poster!, /^https:/, m.name);
  }
});
