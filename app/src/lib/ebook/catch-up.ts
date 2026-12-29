import { ownListKey, takeFromShared } from "@/lib/own-lists";
import { FLAGS, type BookFlag } from "@/lib/tv-link/book-lines";
import {
  BOOK_CHANGES_KEY,
  readBookChanges,
  saveBookChanges,
  sharedBookChanges,
} from "./changes";
import { placeSyncedEBooks, sharedAndOwnEBooks, type EBookLists } from "./library";
import { sharedBookName } from "./shared-name";

const none = (): Record<BookFlag, Set<string>> => ({
  saved: new Set(),
  fav: new Set(),
  later: new Set(),
});

/**
 * At the start: what an older version saved in the shared lists, for who has their own. The log
 * says who took a book off there; that counts as well, and only for them.
 */
export function catchUpEBooks(): void {
  const lists = FLAGS.map((flag) => ({ flag, ...sharedAndOwnEBooks(flag) }));
  // A later start tries again.
  if (lists.some(({ shared, own }) => !shared || own.some(({ ebooks }) => !ebooks))) return;
  const add = new Map<string, EBookLists>();
  const remove = new Map<string, Record<BookFlag, Set<string>>>();
  const done: Array<() => void> = [];
  const log = sharedBookChanges();
  for (const { flag, base, shared, own } of lists) {
    const taken = takeFromShared(
      base,
      shared!.map(({ id }) => id),
      own.map(({ id, ebooks }) => ({ id, marks: ebooks!.map((ebook) => ebook.id) })),
    );
    done.push(taken.done);
    const fresh = shared!.filter(({ id }) => taken.fresh.has(id));
    for (const owner of taken.owners) {
      if (!add.has(owner)) add.set(owner, { saved: [], fav: [], later: [] });
      if (!remove.has(owner)) remove.set(owner, none());
      add.get(owner)![flag] = fresh;
    }
  }
  for (const [owner, books] of add) {
    // Without a log of their own, the shared one still counts for them.
    if (localStorage.getItem(ownListKey(BOOK_CHANGES_KEY, owner)) !== null) {
      const mine = readBookChanges(owner);
      let any = false;
      for (const [name, changes] of Object.entries(log))
        for (const flag of FLAGS) {
          const change = changes[flag];
          if (change?.by !== owner || change.at <= (mine[name]?.[flag]?.at ?? 0)) continue;
          mine[name] = { ...mine[name], [flag]: change };
          any = true;
          if (change.on) continue;
          const held = lists.find((list) => list.flag === flag)!.own.find(({ id }) => id === owner);
          for (const ebook of held?.ebooks ?? [])
            if (sharedBookName(ebook) === name) remove.get(owner)![flag].add(ebook.id);
        }
      if (any && !saveBookChanges(mine, owner)) return;
    }
    if (!placeSyncedEBooks(owner, books, remove.get(owner)!)) return;
  }
  for (const note of done) note();
}
