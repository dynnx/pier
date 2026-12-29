import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DEFAULT } from "../src/lib/settings/defaults";
import { bookName, joinPlace, type BookPlace } from "../src/lib/tv-link/book-names";
import { booksRound, type BooksHere } from "../src/lib/tv-link/book-lines";
import { ownId, ownRound, readRating, stampOf, type OwnHere } from "../src/lib/tv-link/own-lines";
import type { Json, SyncItems } from "../src/lib/tv-link/sync";
import { syncLines, type SyncStores } from "../src/lib/tv-link/sync-lines";
import {
  changeAt,
  joinTicks,
  placeOf,
  stampTicks,
  watchedRound,
  type Ticks,
  type TicksByKey,
} from "../src/lib/tv-link/watched-lines";

// The same examples run in the iPhone and Apple TV apps, so all of them read one file alike.
const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../tools/parity/examples/${name}`, import.meta.url), "utf8"));

const seen = read("seen.json") as {
  now: number;
  join: Array<{ name: string; a: Ticks; b: Ticks; expected: Ticks }>;
  videos: Array<{ video: string; key: string | null; episode?: string }>;
  changes: Array<{ name: string; held?: number; now: number; expected: number }>;
  stores: Array<{
    name: string;
    first: boolean;
    known: TicksByKey;
    watched: string[];
    unticked: string[];
    expected: TicksByKey;
  }>;
  rounds: Array<{
    name: string;
    file: SyncItems;
    local: TicksByKey;
    news: SyncItems;
    localAfter: TicksByKey;
    stopped?: boolean;
  }>;
};

for (const { name, a, b, expected } of seen.join)
  test(`joining ticks: ${name}`, () => {
    assert.deepEqual(joinTicks(a, b), expected);
    assert.deepEqual(joinTicks(b, a), expected);
    assert.deepEqual(joinTicks(expected, a), expected);
  });

for (const { video, key, episode } of seen.videos)
  test(`where the tick of "${video}" is kept`, () => {
    assert.deepEqual(placeOf(video), key === null ? null : { key, episode });
  });

for (const { name, held, now, expected } of seen.changes)
  test(`the time of a tick: ${name}`, () => assert.equal(changeAt(held, now), expected));

for (const { name, first, known, watched, unticked, expected } of seen.stores)
  test(`ticks on this device: ${name}`, () =>
    assert.deepEqual(stampTicks(known, watched, unticked, seen.now, first), expected));

for (const { name, file, local, news, localAfter, stopped = false } of seen.rounds)
  test(`a round of ticks: ${name}`, () => {
    const round = watchedRound(file, local);
    assert.deepEqual(round, { news, local: localAfter, stopped });
    if (stopped) return;
    // A second round finds nothing left to do.
    assert.deepEqual(watchedRound({ ...file, ...news }, localAfter).news, {});
  });

type Row = { video: string; position: number; duration: number; next?: boolean; at?: number };
const next = read("next-episode.json") as {
  incoming: Array<{
    name: string;
    held: Row | null;
    key: string;
    at: number;
    value: Json;
    after: Row | null;
  }>;
  outgoing: Array<{ name: string; held: Row; key: string; value: Record<string, Json> }>;
};

type Held = ReturnType<SyncStores["watching"]>[number];

function watching(id: string, row: Row | null) {
  const episode = row && /(\d+)$/.exec(row.video);
  const list: Held[] = row
    ? [
        {
          id,
          type: "series",
          name: "Show",
          season: 1,
          episode: Number(episode?.[1]),
          videoId: row.video,
          positionMs: row.position * 1000,
          durationMs: row.duration * 1000,
          t: row.at ?? 1,
        },
      ]
    : [];
  const stores = {
    settings: () => DEFAULT,
    watching: () => list,
    playing: () => null,
    clearWatching: () => list.splice(0),
    saveWatching: (entry: Held) => list.splice(0, list.length, entry),
  } as unknown as SyncStores;
  const line = syncLines(stores).find((one) => one.key === "watch|");
  assert.ok(line);
  return { list, line };
}

for (const { name, held, key, at, value, after } of next.incoming)
  test(`Continue Watching from another device: ${name}`, () => {
    const { list, line } = watching(key.split("|")[1], held);
    line.write({ [key]: value }, { [key]: at });
    const row = list[0];
    assert.deepEqual(
      row
        ? {
            video: row.videoId,
            position: row.positionMs / 1000,
            duration: row.durationMs / 1000,
            next: row.durationMs === 0,
          }
        : null,
      after,
    );
  });

for (const { name, held, key, value } of next.outgoing)
  test(`Continue Watching to another device: ${name}`, () => {
    const {
      position,
      duration,
      next: marked,
    } = (watching(key.split("|")[1], held).line.read()?.[key] ?? {}) as Record<string, Json>;
    assert.deepEqual(
      { position, duration, ...(marked === undefined ? {} : { next: marked }) },
      value,
    );
  });

const books = read("books.json") as {
  names: Array<{ from: string; plugin?: string; item: string; book: string | null }>;
  places: Array<{
    name: string;
    held: BookPlace | null;
    incoming: BookPlace;
    after: BookPlace | null;
  }>;
};

for (const { from, plugin, item, book } of books.names)
  test(`the shared name of a ${from} book ${plugin ?? ""} "${item}"`, () =>
    assert.equal(bookName(from, item, plugin), book));

for (const { name, held, incoming, after } of books.places)
  test(`the place in a book: ${name}`, () => assert.deepEqual(joinPlace(held, incoming), after));

const { shelves } = read("books.json") as {
  shelves: Array<{
    name: string;
    file: SyncItems;
    here: BooksHere["books"];
    known: BooksHere["known"];
    changes: BooksHere["changes"];
    news: SyncItems;
    on: Array<[string, string]>;
    off: Array<[string, string]>;
  }>;
};
for (const { name, file, here, known, changes, news, on, off } of shelves)
  test(`a round of books: ${name}`, () => {
    const round = booksRound(file, { books: here, known, changes, mine: () => true });
    assert.deepEqual(round.news, news);
    assert.deepEqual(
      round.on.map(({ book, flag }) => [book, flag]),
      on,
    );
    assert.deepEqual(
      round.off.map(({ book, flag }) => [book, flag]),
      off,
    );
  });

const own = read("own.json") as {
  ids: Array<[string, boolean]>;
  scores: Array<[Json, number | null]>;
  rounds: Array<{
    name: string;
    file: SyncItems;
    local: OwnHere["local"];
    known: SyncItems | null;
    gone: OwnHere["gone"];
    news: SyncItems;
    take: SyncItems;
    stopped?: boolean;
  }>;
};
for (const [id, travels] of own.ids)
  test(`a title that may travel: "${id}"`, () => assert.equal(ownId(id), travels));
for (const [score, expected] of own.scores)
  test(`a score of ${JSON.stringify(score)}`, () =>
    assert.equal(readRating({ score, type: "movie", name: "" })?.score ?? null, expected));
for (const { name, file, local, known, gone, news, take, stopped } of own.rounds)
  test(`reminders, scores and collections: ${name}`, () => {
    const kept =
      known &&
      Object.fromEntries(
        Object.entries(known).map(([key, { at, v }]) => [
          key,
          { at, v: v === null ? null : stampOf(v) },
        ]),
      );
    const all = [...Object.keys(file), ...Object.keys(local), ...Object.keys(gone)];
    const prefix = `${all[0].split("|")[0]}|`;
    const round = ownRound(prefix, file, { local, known: kept, gone });
    assert.deepEqual(round.news, news);
    assert.deepEqual(round.take, take);
    assert.equal(round.stopped, stopped ?? false);
  });
