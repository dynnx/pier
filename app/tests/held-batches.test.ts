import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// An older app tells a sign-out as if everything had been taken off, all at one time. Such a
// batch takes nothing off here (requests.md, rule 12).
const { emptyBook, look, merge, pick, readBook } = await import("../src/lib/tv-link/sync");
type Lines = Parameters<typeof look>[1];
type Line = Lines[number];
type Items = Parameters<typeof merge>[2];
type Json = Items[string]["v"];

const T = 1_790_000_000_000;
const DAY = 86_400_000;
const watch = (n: number, video = `tt${n}`) => `watch|tt${n}|${video}`;
const saved = (n: number) => `watchlist|tt${n}`;

function device(count: number) {
  const held: Record<string, Json> = {};
  const writes: string[] = [];
  const off: Record<string, number> = {};
  const line = (key: string, more: Partial<Line>): Line => ({
    key,
    read: () => Object.fromEntries(Object.entries(held).filter(([name]) => name.startsWith(key))),
    write: (changes) => {
      for (const [name, value] of Object.entries(changes)) {
        writes.push(name);
        if (value === null) delete held[name];
        else held[name] = value;
      }
    },
    takenOff: (name) => off[name] ?? null,
    ...more,
  });
  const lines: Lines = [
    line("watch|", { group: (key) => key.slice(0, key.lastIndexOf("|")) }),
    line("watchlist|", {}),
  ];
  for (let n = 1; n <= count; n++) held[watch(n)] = held[saved(n)] = n;
  const book = emptyBook();
  look(book, lines, T);
  return { held, off, writes, lines, book };
}
const gone = (keys: string[], at: number, h?: 1): Items =>
  Object.fromEntries(keys.map((key) => [key, { at, v: null, ...(h && { h }) }]));
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const both = (n: number) => range(n).flatMap((i) => [watch(i), saved(i)]);
const all = () => true;

test("more than three titles at one time are held: nothing written, nothing sent back", () => {
  const { held, writes, lines, book } = device(8);
  const sent = gone(both(4), T + 50);
  merge(book, lines, sent, T + 100);
  look(book, lines, T + 200);
  assert.equal(Object.keys(held).length, 16);
  assert.deepEqual(writes, []);
  const theirs = Object.fromEntries(Object.entries(sent).map(([key, { at }]) => [key, at]));
  const news = pick(book, lines, theirs, all).items;
  assert.ok(both(4).every((key) => !(key in news)));
  assert.equal(book.items[saved(1)].at < T + 50, true, "its own time stays");
});

test("three titles, both lists, count as three and go", () => {
  const { held, lines, book } = device(8);
  merge(book, lines, gone(both(3), T + 50), T + 100);
  assert.equal(Object.keys(held).length, 10);
});

test("two or three that would empty one of the lists are held, a single one never is", () => {
  for (const [count, keys, left] of [
    [2, range(2).map(saved), 4],
    [3, range(3).map((n) => watch(n)), 6],
    [3, range(2).map(saved), 4],
    [1, both(1), 0],
  ] as const) {
    const { held, lines, book } = device(count);
    merge(book, lines, gone([...keys], T + 50), T + 100);
    assert.equal(Object.keys(held).length, left, `${count} here, ${keys.length} taken off`);
  }
});

test("a removal by hand goes through, also the same one after it was held", () => {
  const { held, lines, book } = device(8);
  merge(book, lines, gone(both(5), T + 50), T + 100);
  merge(book, lines, gone([saved(1)], T + 50, 1), T + 110);
  assert.ok(!(saved(1) in held));
  assert.equal(book.held?.[saved(1)], undefined);
  assert.equal(Object.keys(held).length, 15);
  merge(book, lines, gone(both(8), T + 120, 1), T + 130);
  assert.deepEqual(held, {});
  assert.equal(book.held, undefined);
});

test("held also after a restart, in a smaller delivery and after 120 days", () => {
  const { held, lines, book } = device(8);
  merge(book, lines, gone(both(5), T + 50), T + 100);
  let now = T + 100;
  let kept = readBook(JSON.stringify(book));
  for (let i = 0; i < 12; i++) {
    now += 10 * DAY;
    look(kept, lines, now);
    merge(kept, lines, gone([watch(1), saved(1)], T + 50), now);
    kept = readBook(JSON.stringify(kept));
  }
  assert.equal(Object.keys(held).length, 16);
  assert.deepEqual(Object.keys(kept.held ?? {}).sort(), [watch(1), saved(1)].sort());
});

test("a change made here is told as later than the held one, however far ahead that is", () => {
  const { held, off, lines, book } = device(8);
  const at = T + 5 * DAY;
  merge(book, lines, gone(both(5), at), T + 100);
  held[watch(1)] = 50;
  delete held[saved(2)];
  off[saved(2)] = T + 200;
  look(book, lines, T + 200);
  assert.deepEqual(book.items[watch(1)], { at: at + 1, v: 50 });
  assert.deepEqual(book.items[saved(2)], { at: at + 1, v: null, h: 1 });
  merge(book, lines, {}, T + 300);
  assert.equal(book.held?.[watch(1)], undefined);
  assert.equal(book.held?.[saved(2)], undefined);
});

test("next episodes that take the place of the ones before are no batch", () => {
  const { held, lines, book } = device(5);
  const sent: Items = gone(
    range(5).map((n) => watch(n)),
    T + 50,
  );
  for (const n of range(5)) sent[watch(n, "next")] = { at: T + 50, v: 0 };
  merge(book, lines, sent, T + 100);
  assert.deepEqual(
    Object.keys(held)
      .filter((key) => key.startsWith("watch|"))
      .sort(),
    range(5).map((n) => watch(n, "next")),
  );
  assert.equal(book.held, undefined);
});

test("a title that isn't here yet stays when it comes later", () => {
  const { held, lines, book } = device(0);
  merge(book, lines, gone(both(5), T + 50), T + 100);
  merge(book, lines, { [saved(1)]: { at: T + 10, v: 1 } }, T + 110);
  merge(book, lines, gone(both(5), T + 50), T + 120);
  assert.deepEqual(held, { [saved(1)]: 1 });
});

test("what a backup brings back is told, also where a held removal is known", () => {
  const { lines, book } = device(8);
  book.back = { [watch(1)]: T + 80 };
  merge(book, lines, gone(both(5), T + 50), T + 100);
  assert.deepEqual(book.items[watch(1)], { at: T + 80, v: 1 });
  assert.equal(book.held?.[watch(1)], undefined);
});

test("other lists aren't held", () => {
  const { lines, book } = device(0);
  const keys = range(6).map((n) => `list|own${n}`);
  merge(book, lines, gone(keys, T + 50), T + 100);
  assert.ok(keys.every((key) => book.items[key].v === null));
  assert.equal(book.held, undefined);
});

test("a title put back right after a batch wins", () => {
  // Taken off by hand here, all in one go, and one of them put back in the same moment.
  const { held, off, lines, book } = device(8);
  for (const key of both(6)) {
    delete held[key];
    off[key] = T + 60;
  }
  look(book, lines, T + 60);
  const removed = book.items[saved(1)].at;
  held[saved(1)] = 1;
  delete off[saved(1)];
  look(book, lines, T + 60);
  assert.equal(book.items[saved(1)].v, 1);
  assert.ok(book.items[saved(1)].at > removed);

  // Held back here, where the title wasn't, and then added.
  const fresh = device(0);
  const at = T + DAY;
  merge(fresh.book, fresh.lines, gone(both(5), at), T + 100);
  fresh.held[saved(1)] = 1;
  look(fresh.book, fresh.lines, T + 110);
  assert.deepEqual(fresh.book.items[saved(1)], { at: at + 1, v: 1 });
});

test("the rest of a held batch is held too when it comes a round later", () => {
  const { held, lines, book } = device(12);
  merge(book, lines, gone(range(6).map(saved), T + 50), T + 100);
  const kept = readBook(JSON.stringify(book));
  merge(
    kept,
    lines,
    gone(
      [7, 8].flatMap((n) => [saved(n), watch(n)]),
      T + 50,
    ),
    T + 200,
  );
  assert.equal(Object.keys(held).length, 24);
  assert.deepEqual(kept.held?.[saved(8)], { at: T + 50, seen: T + 200 });
  // Told by a person, or of another time: carried out.
  merge(kept, lines, gone([saved(9)], T + 50, 1), T + 300);
  merge(kept, lines, gone([saved(10)], T + 51), T + 300);
  assert.deepEqual(
    [saved(9), saved(10)].filter((key) => key in held),
    [],
  );
  assert.equal(Object.keys(held).length, 22);
});
