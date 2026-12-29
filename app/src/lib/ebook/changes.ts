import { ownListKey } from "@/lib/own-lists";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import type { BookChange, BookFlag } from "@/lib/tv-link/book-lines";

// The last thing somebody did with a book here, by its shared name. Only a book that somebody took
// off may leave the file. The book lists were everyone's once, with one log that says who; that one
// is only read now. A book somebody took off then stays off the lists that came from it.

export type OwnBookChange = BookChange & {
  by: string;
  /** The file has it. */
  done?: true;
};
export type BookChangeLog = Record<string, Partial<Record<BookFlag, OwnBookChange>>>;

export const BOOK_CHANGES_KEY = "harbor.ebook.changes.v1";
const KEPT = 2000;

function read(key: string): BookChangeLog | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as BookChangeLog)
      : null;
  } catch {
    return null;
  }
}

/** From when the lists were everyone's. */
export const sharedBookChanges = (): BookChangeLog => read(BOOK_CHANGES_KEY) ?? {};

export function readBookChanges(owner: string): BookChangeLog {
  const own = read(ownListKey(BOOK_CHANGES_KEY, owner));
  if (own || owner === "default") return own ?? {};
  const mine = ([, change]: [string, OwnBookChange]) => change?.by === owner;
  return Object.fromEntries(
    Object.entries(sharedBookChanges())
      .map(([name, flags]) => [name, Object.fromEntries(Object.entries(flags).filter(mine))])
      .filter(([, flags]) => Object.keys(flags).length > 0),
  );
}

export function saveBookChanges(log: BookChangeLog, owner: string): boolean {
  const newest = (name: string): number =>
    Math.max(0, ...Object.values(log[name]).map((change) => change.at));
  const names = Object.keys(log).filter((name) => Object.keys(log[name]).length > 0);
  const kept =
    names.length > KEPT ? names.sort((a, b) => newest(b) - newest(a)).slice(0, KEPT) : names;
  return setItemWithRecovery(
    ownListKey(BOOK_CHANGES_KEY, owner),
    JSON.stringify(Object.fromEntries(kept.map((n) => [n, log[n]]))),
  );
}

export function rememberBookChange(name: string, flag: BookFlag, on: boolean, by: string): void {
  const log = readBookChanges(by);
  saveBookChanges({ ...log, [name]: { ...log[name], [flag]: { on, at: Date.now(), by } } }, by);
}
