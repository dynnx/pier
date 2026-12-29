import { primaryProfileId, profilesHere } from "@/lib/active-profile-id";
import type { EBook } from "@/lib/ebook/api";
import {
  readBookChanges,
  saveBookChanges,
  sharedBookChanges,
  type BookChangeLog,
} from "@/lib/ebook/changes";
import {
  ebookListsToSync,
  placeSyncedEBooks,
  storedEBookLists,
  type EBookLists,
} from "@/lib/ebook/library";
import { ebookMovedAt, listEBookResumes, loadEBookResume } from "@/lib/ebook/reader-state";
import { bookFromSharedName, sharedBookName } from "@/lib/ebook/shared-name";
import { pierOwner } from "@/lib/own-lists";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import {
  BOOK,
  bookText,
  booksRound,
  FLAGS,
  flagsOf,
  placesRound,
  type BookChanges,
  type BookFlag,
  type KeptPlace,
  type KnownBook,
  type LocalBook,
  type OwnPlace,
} from "./book-lines";
import type { SyncItems } from "./sync";

/** The books of the open profile, joined with its file on GitHub. */
export type BookShelf = {
  /** What the file is missing, or null when the books here can't be read now. */
  round: (items: SyncItems, now: number) => SyncItems | null;
  /** The news of the last round is in the file. Until then it is sent again. */
  arrived: () => void;
};

/** What the file said last. */
export const BOOKS_KNOWN_KEY = "harbor.books.known.v1.";
/** The places other devices read to, beside the reader's own. */
export const BOOKS_PLACE_KEY = "harbor.books.place.v1.";
/** The lists as they were before the first round, for when that went wrong. */
export const BOOKS_BEFORE_KEY = "harbor.books.before.v1";

let onItsWay: { profile: string; books: SyncItems } | null = null;

type Known = Record<string, KnownBook>;

function readBag<T>(key: string): Record<string, T> | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, T>)
      : null;
  } catch {
    return null;
  }
}

/** False when no copy could be made; then nothing is touched. */
function keepCopy(): boolean {
  if (localStorage.getItem(BOOKS_BEFORE_KEY) !== null) return true;
  return setItemWithRecovery(BOOKS_BEFORE_KEY, JSON.stringify(storedEBookLists()));
}

/** The books that were here before the first round. */
function namesBefore(): Set<string> {
  const names = new Set<string>();
  for (const list of Object.values(readBag<unknown>(BOOKS_BEFORE_KEY) ?? {}))
    try {
      const ebooks: unknown = typeof list === "string" ? JSON.parse(list) : [];
      for (const ebook of Array.isArray(ebooks) ? (ebooks as EBook[]) : []) {
        const name = sharedBookName({ ...ebook, id: String(ebook?.id) });
        if (name) names.add(name);
      }
    } catch {
      // That list could not be read then either.
    }
  return names;
}

function booksOf(lists: EBookLists): {
  books: Record<string, LocalBook>;
  ids: Record<string, Set<string>>;
} {
  const books: Record<string, LocalBook> = {};
  const ids: Record<string, Set<string>> = {};
  for (const flag of FLAGS)
    for (const ebook of lists[flag]) {
      const name = sharedBookName(ebook);
      if (!name) continue;
      books[name] ??= {
        title: bookText(ebook.title),
        author: bookText(ebook.authors[0]),
        saved: false,
        fav: false,
        later: false,
      };
      books[name][flag] = true;
      (ids[name] ??= new Set()).add(ebook.id);
    }
  return { books, ids };
}

/** The place in each book this person read, by its shared name. */
function placesOf(profile: string, lists: EBookLists): Record<string, OwnPlace> {
  const works = new Map(
    FLAGS.flatMap((flag) => lists[flag]).map((ebook) => [ebook.id, ebook.openLibraryWork]),
  );
  const out: Record<string, OwnPlace> = {};
  // Oldest first, so of two copies the one read last counts.
  for (const { bookId, resume } of listEBookResumes(profile)) {
    const name = sharedBookName({ id: bookId, openLibraryWork: works.get(bookId) });
    if (!name) continue;
    const done = resume.bookProgress;
    const p = typeof done === "number" && done > 0 && done <= 100 ? done / 100 : null;
    out[name] = { p, at: ebookMovedAt(resume) };
  }
  return out;
}

function changesOf(log: BookChangeLog, profile: string): Record<string, BookChanges> {
  const out: Record<string, BookChanges> = {};
  for (const [name, changes] of Object.entries(log)) {
    const own = Object.entries(changes).filter(([, c]) => c.by === profile && !c.done);
    if (own.length > 0) out[name] = Object.fromEntries(own);
  }
  return out;
}

/** The log after a round: what the file has is settled, what was taken off stays noted. */
function settle(
  log: BookChangeLog,
  profile: string,
  waiting: Record<string, BookChanges>,
  back: Set<string>,
): BookChangeLog {
  const out: BookChangeLog = {};
  for (const [name, changes] of Object.entries(log)) {
    const kept: BookChangeLog[string] = {};
    for (const [flag, change] of Object.entries(changes) as Array<
      [BookFlag, NonNullable<BookChangeLog[string][BookFlag]>]
    >) {
      const still = waiting[name]?.[flag];
      if (change.by !== profile || change.done) {
        if (!back.has(`${flag}|${name}`)) kept[flag] = change;
      } else if (still) kept[flag] = change;
      else if (!change.on && !back.has(`${flag}|${name}`)) kept[flag] = { ...change, done: true };
    }
    if (Object.keys(kept).length > 0) out[name] = kept;
  }
  return out;
}

function roundOf(profile: string, items: SyncItems, now: number): SyncItems | null {
  const lists = ebookListsToSync(profile);
  if (!lists || !keepCopy()) return null;
  onItsWay = null;
  const { books, ids } = booksOf(lists);
  const log = readBookChanges(profile);
  const shared = sharedBookChanges();
  const own = placesOf(profile, lists);
  const known = readBag<KnownBook>(BOOKS_KNOWN_KEY + profile);

  // The lists were everyone's once, the files never: a book only goes to the one who saved it, not
  // to all who went on from the shared list. What was there before that was noted goes to the first
  // profile and to whoever read it, but not what came from someone else's file since.
  const others = profilesHere()
    .filter(({ id }) => id !== profile)
    .map(({ id }) => readBag<KnownBook>(BOOKS_KNOWN_KEY + id) ?? {});
  const firstHere = others.length === 0 || primaryProfileId() === profile;
  let before: Set<string> | null = null;
  const wasHere = (): Set<string> => (before ??= namesBefore());
  const mine = (name: string): boolean =>
    (firstHere || name in own) &&
    (wasHere().has(name) || !others.some((them) => name in them)) &&
    !Object.values(shared[name] ?? {}).some((change) => change.by !== profile);

  const round = booksRound(items, { books, known, changes: changesOf(log, profile), mine });
  if (round.held.length > 0)
    console.warn("[sync] far more books would be taken off than a person does: kept");

  const add: EBookLists = { saved: [], fav: [], later: [] };
  const remove = { saved: new Set<string>(), fav: new Set<string>(), later: new Set<string>() };
  const back = new Set<string>();
  const copies = new Map(FLAGS.flatMap((flag) => lists[flag]).map((ebook) => [ebook.id, ebook]));
  for (const { book, flag, at, title, author } of round.on.sort((a, b) => b.at - a.at)) {
    const taken = log[book]?.[flag] ?? shared[book]?.[flag];
    // It was taken off here after that.
    if (taken && !taken.on && taken.at >= at) continue;
    const [here] = ids[book] ?? [];
    const ebook: EBook | null = here
      ? (copies.get(here) ?? null)
      : bookFromSharedName(book, title, author);
    if (!ebook) continue;
    add[flag].push(ebook);
    back.add(`${flag}|${book}`);
  }
  for (const { book, flag } of round.off) for (const id of ids[book]) remove[flag].add(id);
  // Noted first: were the app closed halfway, a book put on here would count as saved here. One
  // to be taken off stays noted as here until it is.
  if (round.on.length > 0) {
    const placing: Known = { ...round.known };
    for (const { book, flag } of round.off) placing[book] = { ...placing[book], [flag]: true };
    if (!setItemWithRecovery(BOOKS_KNOWN_KEY + profile, JSON.stringify(placing))) return null;
  }
  // Not all of it could be kept: the next round tries again from what was known.
  if (!placeSyncedEBooks(profile, add, remove)) return null;
  setItemWithRecovery(BOOKS_KNOWN_KEY + profile, JSON.stringify(round.known satisfies Known));
  saveBookChanges(settle(log, profile, round.changes, back), profile);

  const kept = readBag<KeptPlace>(BOOKS_PLACE_KEY + profile) ?? {};
  const places = placesRound(items, own, kept, now);
  setItemWithRecovery(BOOKS_PLACE_KEY + profile, JSON.stringify(places.kept));
  // A book that is held back keeps its note, or it would count as settled.
  const held = new Set(round.held.map((book) => BOOK + book));
  const settled = Object.entries(round.news).filter(([key]) => !held.has(key));
  onItsWay = { profile, books: Object.fromEntries(settled) };
  return { ...round.news, ...places.news };
}

function arrived(): void {
  if (!onItsWay) return;
  const { profile, books } = onItsWay;
  onItsWay = null;
  const known = readBag<KnownBook>(BOOKS_KNOWN_KEY + profile) ?? {};
  const waiting = changesOf(readBookChanges(profile), profile);
  for (const [key, { at, v }] of Object.entries(books)) {
    const name = key.slice(BOOK.length);
    known[name] = { ...flagsOf(v), at };
    for (const flag of FLAGS)
      if (waiting[name]?.[flag]?.on === known[name][flag]) delete waiting[name][flag];
  }
  if (!setItemWithRecovery(BOOKS_KNOWN_KEY + profile, JSON.stringify(known))) return;
  saveBookChanges(settle(readBookChanges(profile), profile, waiting, new Set()), profile);
}

export const bookShelf: BookShelf = {
  round: (items, now) => roundOf(pierOwner(), items, now),
  arrived,
};

/**
 * How far another device read in this book, from 0 to 1, when that was later than here. The
 * reader's own exact place counts as long as it is the newer one.
 */
export function placeElsewhere(
  profile: string,
  ebook: Pick<EBook, "id" | "openLibraryWork">,
): { p: number; at: number } | null {
  const name = sharedBookName(ebook);
  const kept = name ? readBag<KeptPlace>(BOOKS_PLACE_KEY + profile)?.[name] : undefined;
  if (!kept || kept.from !== "elsewhere") return null;
  const own = loadEBookResume(profile, ebook.id);
  const readHere = !!own && (own.bookProgress ?? 0) > 0 && ebookMovedAt(own) > kept.heard;
  return readHere ? null : { p: kept.p, at: kept.at };
}
