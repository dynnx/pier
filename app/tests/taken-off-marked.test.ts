import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// A removal a person made says so (`h: 1`), and whoever passes it on keeps that.
const { emptyBook, look, merge, pick, readBook, readItems } =
  await import("../src/lib/tv-link/sync");
type Lines = Parameters<typeof look>[1];
type Line = Lines[number];
type Json = Parameters<NonNullable<Line["mark"]>>[0];

/** A line over a plain object, with what was taken off by hand beside it. */
function shelf(key: string, start: Record<string, Json>) {
  const held = { ...start };
  const off: Record<string, number> = {};
  const line: Line = {
    key,
    group: (name) => name.split("|")[1],
    read: () => ({ ...held }),
    write: (changes) => {
      for (const [name, value] of Object.entries(changes))
        if (value === null) delete held[name];
        else held[name] = value;
    },
    takenOff: (name) => off[name] ?? null,
  };
  return { held, off, lines: [line] };
}
const all = () => true;
const T = 1_790_000_000_000;

for (const kind of ["watch|", "watchlist|"]) {
  test(`${kind} a removal by hand is marked, one that takes another's place is not`, () => {
    const key = (name: string) => `${kind}${name}`;
    const { held, off, lines } = shelf(kind, { [key("a|1")]: 1, [key("b|1")]: 1, [key("c|1")]: 1 });
    const book = emptyBook();
    look(book, lines, T);
    delete held[key("a|1")];
    off[key("a|1")] = T + 5;
    delete held[key("b|1")];
    held[key("b|2")] = 1;
    delete held[key("c|1")];
    look(book, lines, T + 10);
    assert.deepEqual(book.items[key("a|1")], { at: T + 5, v: null, h: 1 });
    assert.equal(book.items[key("b|1")].v, null);
    assert.ok(!("h" in book.items[key("b|1")]), "the next episode took its place");
    assert.notEqual(book.items[key("c|1")].v, null, "nobody took it off");

    const sent = pick(book, lines, {}, all).items;
    assert.deepEqual(sent[key("a|1")], { at: T + 5, v: null, h: 1 });
    const kept = readBook(JSON.stringify(book));
    assert.deepEqual(kept.items[key("a|1")], { at: T + 5, v: null, h: 1 });

    held[key("a|1")] = 2;
    look(book, lines, T + 20);
    assert.ok(!("h" in book.items[key("a|1")]), "and it is over when the title is back");
  });
}

test("other lists are not marked", () => {
  const { held, off, lines } = shelf("list|", { "list|a": 1 });
  const book = emptyBook();
  look(book, lines, T);
  delete held["list|a"];
  off["list|a"] = T + 5;
  look(book, lines, T + 10);
  assert.deepEqual(book.items["list|a"], { at: T + 5, v: null });
});

test("a mark only counts on a removal, and only as 1", () => {
  const items = readItems({
    "watch|a|a": { at: 5, v: null, h: 1 },
    "watch|b|b": { at: 5, v: 1, h: 1 },
    "watch|c|c": { at: 5, v: null, h: true },
    "watch|d|d": { at: 5, v: null },
  });
  assert.deepEqual(items["watch|a|a"], { at: 5, v: null, h: 1 });
  for (const name of ["b", "c", "d"]) assert.ok(!("h" in items[`watch|${name}|${name}`]), name);
});

test("a marked removal is passed on with its mark, also to what is older in its group", () => {
  const { held, lines } = shelf("watch|", { "watch|a|1": 1, "watch|a|2": 1 });
  const book = emptyBook();
  look(book, lines, T);
  merge(book, lines, readItems({ "watch|a|1": { at: T + 5, v: null, h: 1 } }), T + 10);
  assert.deepEqual(held, {});
  // The older one just before it, so what came at that very moment still counts (BUG 508).
  for (const [key, at] of [
    ["watch|a|1", T + 5],
    ["watch|a|2", T + 4],
  ] as const)
    assert.deepEqual(pick(book, lines, {}, all).items[key], { at, v: null, h: 1 }, key);
});

test("an unmarked removal covers without a mark, and gets one that comes later for the same", () => {
  const { lines } = shelf("watch|", { "watch|a|1": 1, "watch|a|2": 1 });
  const book = emptyBook();
  look(book, lines, T);
  merge(book, lines, { "watch|a|1": { at: T + 5, v: null } }, T + 10);
  assert.deepEqual(book.items["watch|a|2"], { at: T + 4, v: null });
  merge(book, lines, { "watch|a|1": { at: T + 5, v: null, h: 1 } }, T + 11);
  assert.deepEqual(book.items["watch|a|1"], { at: T + 5, v: null, h: 1 });
  merge(book, lines, { "watch|a|1": { at: T + 5, v: null } }, T + 12);
  assert.deepEqual(book.items["watch|a|1"], { at: T + 5, v: null, h: 1 }, "and keeps it");
});

test("the mark survives an app that closed while the removal was being placed", () => {
  const { held, lines } = shelf("watch|", { "watch|a|1": 1 });
  const book = emptyBook();
  look(book, lines, T);
  let saved = "";
  merge(book, lines, { "watch|a|1": { at: T + 5, v: null, h: 1 } }, T + 10, (half) => {
    saved = JSON.stringify(half);
  });
  assert.deepEqual(held, {});
  const again = readBook(saved);
  look(again, lines, T + 20);
  assert.deepEqual(again.items["watch|a|1"], { at: T + 5, v: null, h: 1 });
});
