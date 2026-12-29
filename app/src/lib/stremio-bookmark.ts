import { newLibraryItem, removeStremioBookmark, saveStremioBookmark } from "@/lib/stremio";
import { withItemLock } from "@/lib/stremio-item-lock";
import { keepChanges, settleChoice } from "@/lib/stremio-write-queue";

/** Puts a title on the account's watchlist or takes it off; without an answer that waits. */
export function bookmarkInCloud(
  authKey: string,
  id: string,
  saved: boolean,
  input: { type?: string; name?: string; poster?: string } = {},
): Promise<void> {
  return withItemLock(id, async () => {
    try {
      if (saved) await saveStremioBookmark(authKey, id, input, true);
      else await removeStremioBookmark(authKey, id);
      settleChoice(authKey, id, "saved");
    } catch {
      const item = newLibraryItem(id, input, new Date().toISOString());
      keepChanges(authKey, item, { choice: { saved } }, false);
    }
  });
}
