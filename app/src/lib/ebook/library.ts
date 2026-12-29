import { listOwner, listOwners, onListOwner, ownListKey, readOwnList } from "@/lib/own-lists";
import { keepIfDamaged, setItemWithRecovery } from "@/lib/storage-recovery";
import type { BookFlag } from "@/lib/tv-link/book-lines";
import type { EBook } from "./api";
import { rememberBookChange } from "./changes";
import { applyLocalEBookDetails } from "./local-details";
import { sharedBookName } from "./shared-name";

const STORES: Record<BookFlag, { store: string; legacy: string }> = {
  saved: { store: "harbor.ebook.library.v1", legacy: "harbor.novel.library.v1" },
  fav: { store: "harbor.ebook.favorites.v1", legacy: "harbor.novel.favorites.v1" },
  later: { store: "harbor.ebook.read-later.v1", legacy: "harbor.novel.read-later.v1" },
};

/** The books in somebody's list, or null when it can't be read. */
function read(flag: BookFlag, owner = listOwner()): EBook[] | null {
  const { store, legacy } = STORES[flag];
  return parse(readOwnList(store, owner, { older: legacy }));
}

function parse(stored: string | null): EBook[] | null {
  try {
    const value: unknown = JSON.parse(stored ?? "[]");
    if (!Array.isArray(value)) return null;
    return value
      .filter((ebook): ebook is EBook => !!ebook && typeof ebook === "object" && !!ebook.id)
      .map((ebook) => ({
        ...ebook,
        id: String(ebook.id).includes(":") ? String(ebook.id) : `anilist:${ebook.id}`,
        source: ebook.source ?? "anilist",
        authors: ebook.authors ?? [],
      }))
      .map(applyLocalEBookDetails);
  } catch {
    return null;
  }
}

/** False when the list could not be kept; then nothing changed. */
function write(flag: BookFlag, ebooks: EBook[], owner: string): boolean {
  const store = ownListKey(STORES[flag].store, owner);
  return keepIfDamaged(store, Array.isArray) && setItemWithRecovery(store, JSON.stringify(ebooks));
}

const changed = (): void => void window.dispatchEvent(new Event("harbor:ebook-library"));
onListOwner(changed);

function toggle(flag: BookFlag, ebook: EBook): boolean {
  const owner = listOwner();
  const current = read(flag, owner) ?? [];
  const exists = current.some((item) => item.id === ebook.id);
  const next = exists ? current.filter((item) => item.id !== ebook.id) : [ebook, ...current];
  if (!write(flag, next, owner)) return exists;
  const kept = exists ? (current.find((item) => item.id === ebook.id) ?? ebook) : ebook;
  const name = sharedBookName(kept);
  if (name) rememberBookChange(name, flag, !exists, owner);
  changed();
  return !exists;
}

const has = (flag: BookFlag, id: string): boolean =>
  (read(flag) ?? []).some((ebook) => ebook.id === id);

export const ebookLibrary = (): EBook[] => read("saved") ?? [];
export const ebookInLibrary = (id: string): boolean => has("saved", id);
export const toggleEBookLibrary = (ebook: EBook): boolean => toggle("saved", ebook);

export const favoriteEBooks = (): EBook[] => read("fav") ?? [];
export const ebookIsFavorite = (id: string): boolean => has("fav", id);
export const toggleEBookFavorite = (ebook: EBook): boolean => toggle("fav", ebook);

export const eBookReadLater = (): EBook[] => read("later") ?? [];
export const eBookIsReadLater = (id: string): boolean => has("later", id);
export const toggleEBookReadLater = (ebook: EBook): boolean => toggle("later", ebook);

export type EBookLists = Record<BookFlag, EBook[]>;

/** All three lists of somebody, or null while one of them can't be read. */
export function ebookListsToSync(owner: string): EBookLists | null {
  const saved = read("saved", owner);
  const fav = read("fav", owner);
  const later = read("later", owner);
  return saved && fav && later ? { saved, fav, later } : null;
}

/** One of the shared lists, and those that people have of their own by now. */
export function sharedAndOwnEBooks(flag: BookFlag): {
  base: string;
  shared: EBook[] | null;
  own: Array<{ id: string; ebooks: EBook[] | null }>;
} {
  const { store, legacy } = STORES[flag];
  const own = listOwners()
    .filter((id) => id !== "default" && localStorage.getItem(ownListKey(store, id)) !== null)
    .map((id) => ({ id, ebooks: read(flag, id) }));
  return {
    base: store,
    shared: parse(localStorage.getItem(store) ?? localStorage.getItem(legacy)),
    own,
  };
}

/** The shared lists as they are stored, for the copy made before the first sync. */
export const storedEBookLists = (): Record<string, string | null> =>
  Object.fromEntries(
    Object.values(STORES).map(({ store }) => [store, localStorage.getItem(store)]),
  );

/** Takes over what another device changed. False when it could not all be kept. */
export function placeSyncedEBooks(
  owner: string,
  add: EBookLists,
  remove: Record<BookFlag, Set<string>>,
): boolean {
  let kept = true;
  let any = false;
  for (const flag of Object.keys(STORES) as BookFlag[]) {
    if (add[flag].length === 0 && remove[flag].size === 0) continue;
    const current = read(flag, owner);
    if (!current) return false;
    const held = new Set(current.map((ebook) => ebook.id));
    const next = [
      ...add[flag].filter((ebook) => !held.has(ebook.id)),
      ...current.filter((ebook) => !remove[flag].has(ebook.id)),
    ];
    if (write(flag, next, owner)) any = true;
    else kept = false;
  }
  if (any) changed();
  return kept;
}
