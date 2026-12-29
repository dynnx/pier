import { readActiveStremioAuthKey } from "@/lib/auth";
import { library, type LibraryItem } from "@/lib/stremio";
import { stremioRemovals } from "@/lib/stremio-listed";
import { takeOffWithStremio, watchlistStore } from "@/lib/watchlist";

/** The account's library. What was taken off it with another app leaves the watchlist here too. */
export async function libraryWithRemovals(authKey: string): Promise<LibraryItem[]> {
  const asked = Date.now();
  const store = watchlistStore();
  const items = await library(authKey);
  // Another profile or account may be open by now.
  if (Array.isArray(items) && watchlistStore() === store && readActiveStremioAuthKey() === authKey)
    takeOffWithStremio(
      stremioRemovals(store, authKey, items, asked),
      new Set(items.filter((item) => !item.removed && !item.temp).map((item) => item._id)),
    );
  return items;
}
