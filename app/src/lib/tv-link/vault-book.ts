import { isNewStorage, storageId } from "./lost";
import { emptyBook, ownerOf, type SyncBook, type SyncLine } from "./sync";

/**
 * The sealed book is kept with the secrets, the channel lists and extensions it is about with the
 * web view. When only the web view's storage was made anew (damaged, or a backup that brought back
 * a part), the book still knows all of them and they are not here: that would be told as taken off.
 * Such a book starts over. It keeps what was taken off before, and what it can give back itself;
 * a value it only has the stamp of comes from the other devices again.
 */
export function ofThisStorage(
  book: SyncBook,
  lines: readonly SyncLine[],
  storage = storageId(),
): SyncBook {
  if (!storage || book.storage === storage) return book;
  // From before books had this: only a storage that was new then says that another one is gone.
  if (book.storage === undefined && !isNewStorage(storage)) return { ...book, storage };
  return {
    ...emptyBook(),
    items: Object.fromEntries(
      Object.entries(book.items).filter(([key, { v }]) => v === null || !ownerOf(lines, key)?.load),
    ),
    storage,
  };
}
