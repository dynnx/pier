import { joinPlace, type BookPlace } from "./book-names";
import { LATEST_MOMENT, type Json, type SyncItems } from "./sync";

/**
 * Saved books and the place in them, as every Pier app keeps them on GitHub: "b|<book>" and
 * "bp|<book>". tools/parity/KEYS.md describes the format, tools/parity/examples/books.json holds
 * the examples all apps are tested against.
 */
export const BOOK = "b|";
export const PLACE = "bp|";

export const FLAGS = ["saved", "fav", "later"] as const;
export type BookFlag = (typeof FLAGS)[number];
export type BookFlags = Record<BookFlag, boolean>;

/** What the file said about a book when it was last read or written. */
export type KnownBook = BookFlags & { at: number };
export type LocalBook = BookFlags & { title: string; author: string };
/** Something the person did here. */
export type BookChange = { on: boolean; at: number };
export type BookChanges = Partial<Record<BookFlag, BookChange>>;

export type BooksHere = {
  /** Every book here that has a shared name. */
  books: Record<string, LocalBook>;
  /** What the file said last, or null before the first round. */
  known: Record<string, KnownBook> | null;
  /** What this person did here and the file does not have yet. */
  changes: Record<string, BookChanges>;
  /** Books from before changes were remembered that are this person's. */
  mine: (book: string) => boolean;
};

export type BooksRound = {
  /** What the file is missing. */
  news: SyncItems;
  known: Record<string, KnownBook>;
  changes: Record<string, BookChanges>;
  /** What to put on and take off here. */
  on: Array<{ book: string; flag: BookFlag; at: number; title: string; author: string }>;
  off: Array<{ book: string; flag: BookFlag }>;
  /** Books the file would take off, far more than a person does: they stay here for now. */
  held: string[];
};

const MAX_TEXT = 300;

const bag = (value: unknown): Record<string, Json> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Json>)
    : {};

/** A title or name that may travel. An address never does. */
export function bookText(value: unknown): string {
  if (typeof value !== "string" || value.includes("://")) return "";
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

export function flagsOf(value: unknown): BookFlags {
  const held = bag(value);
  return { saved: held.saved === true, fav: held.fav === true, later: held.later === true };
}

const later = (at: number, held: number): number => Math.min(LATEST_MOMENT, Math.max(at, held + 1));

/** Adds up the books in the file and the ones here. */
export function booksRound(items: SyncItems, here: BooksHere): BooksRound {
  const first = here.known === null;
  const before = here.known ?? {};
  const known = { ...before };
  const changes: Record<string, BookChanges> = {};
  const news: SyncItems = {};
  const on: BooksRound["on"] = [];
  const off: BooksRound["off"] = [];

  const names = new Set([
    ...Object.keys(items).flatMap((key) =>
      key.startsWith(BOOK) && key.length > BOOK.length ? [key.slice(BOOK.length)] : [],
    ),
    ...Object.keys(before),
    ...Object.keys(here.changes),
    ...Object.keys(here.books),
  ]);
  for (const book of names) {
    const item = items[BOOK + book];
    const local = here.books[book];
    const last = before[book];
    const file = item && { ...flagsOf(item.v), at: item.at };
    // An older file than the one of the last round was put back; what was known counts.
    const base = file && (!last || file.at >= last.at) ? file : last;
    const flags = flagsOf(base);
    const held = base?.at ?? 0;
    let at = held;

    const waiting: BookChanges = {};
    for (const flag of FLAGS) {
      const change = here.changes[book]?.[flag];
      if (!change || change.on === flags[flag]) continue;
      // The first time a device joins, it only adds.
      if (first && !change.on) continue;
      const changedThere = !!file && (last ? file[flag] !== last[flag] : !change.on);
      if (changedThere && file.at >= change.at) continue;
      flags[flag] = change.on;
      at = later(change.at, held);
      waiting[flag] = change;
    }
    if (local && !last && here.mine(book))
      for (const flag of FLAGS)
        if (local[flag] && !flags[flag] && !here.changes[book]?.[flag]) {
          flags[flag] = true;
          // Nobody knows when it was saved, so any real change elsewhere is newer.
          at = Math.max(at, held + 1);
        }
    if (Object.keys(waiting).length > 0) changes[book] = waiting;
    if (base) known[book] = { ...flagsOf(base), at: held };

    const theirs = bag(item?.v);
    const title = bookText(theirs.title) || (local?.title ?? "");
    const author = bookText(theirs.author) || (local?.author ?? "");
    const any = FLAGS.some((flag) => flags[flag]);
    if (at > (item?.at ?? 0) && (any || item)) {
      const same = file && FLAGS.every((flag) => file[flag] === flags[flag]);
      if (!same) news[BOOK + book] = { at, v: { ...theirs, title, author, ...flags } };
    }
    for (const flag of FLAGS) {
      if (flags[flag] && !local?.[flag]) on.push({ book, flag, at, title, author });
      if (!flags[flag] && local?.[flag] && last?.[flag]) off.push({ book, flag });
    }
  }

  const lost = new Set(off.map(({ book }) => book)).size;
  if (lost > 20 && lost * 4 > Object.keys(here.books).length) {
    // Still noted as here, so the next round counts them again.
    for (const { book, flag } of off) known[book] = { ...known[book], [flag]: true };
    return { news, known, changes, on, off: [], held: [...new Set(off.map(({ book }) => book))] };
  }
  return { news, known, changes, on, off, held: [] };
}

/** The reader's own place. `p` is null when only the chapter is known. */
export type OwnPlace = { p: number | null; at: number };
/** A place kept beside the reader's own: `heard` is when, on this device's clock. */
export type KeptPlace = BookPlace & { heard: number; from: "here" | "elsewhere" };

export type PlacesRound = { news: SyncItems; kept: Record<string, KeptPlace> };

/** Adds up the places in the file and the ones here. */
export function placesRound(
  items: SyncItems,
  own: Record<string, OwnPlace>,
  kept: Record<string, KeptPlace>,
  now: number,
): PlacesRound {
  const news: SyncItems = {};
  const next: Record<string, KeptPlace> = {};
  const names = new Set([
    ...Object.keys(items).flatMap((key) =>
      key.startsWith(PLACE) && key.length > PLACE.length ? [key.slice(PLACE.length)] : [],
    ),
    ...Object.keys(own),
    ...Object.keys(kept),
  ]);
  for (const book of names) {
    const beside = kept[book];
    const mine = own[book];
    const item = items[PLACE + book];
    const readSince =
      !!mine && mine.p !== null && mine.p > 0 && (!beside || mine.at > beside.heard);
    // Read here after hearing of a place from a clock that runs ahead: still the later one.
    const held: BookPlace | null = readSince
      ? { p: mine.p!, at: beside ? later(mine.at, beside.at) : mine.at }
      : beside
        ? { p: beside.p, at: beside.at }
        : null;
    const theirs = bag(item?.v);
    const joined = item
      ? joinPlace(held, { p: typeof theirs.p === "number" ? theirs.p : 0, at: item.at })
      : held;
    if (!joined) continue;
    if (joined !== held) next[book] = { ...joined, heard: now, from: "elsewhere" };
    else if (beside && !readSince) next[book] = beside;
    else if (joined.at !== mine!.at) next[book] = { ...joined, heard: mine!.at, from: "here" };
    if (joined === held && joined.at > (item?.at ?? 0))
      news[PLACE + book] = { at: joined.at, v: { ...theirs, p: joined.p } };
  }
  return { news, kept: next };
}
