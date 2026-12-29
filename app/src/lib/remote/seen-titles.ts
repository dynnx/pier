import { stremioMovieWatched } from "@/lib/stremio-watched";
import type { LibraryItem } from "@/lib/stremio";
import type { HistoryItem } from "@/lib/trakt/history";
import type { RemoteLibrary } from "./protocol";

const MOST = 3000;

/**
 * What the phone may call watched: films seen to the end and shows ticked as a whole.
 * History is no proof, one episode or ten minutes puts a title in there.
 */
export function seenTitles(
  marks: Iterable<string>[],
  stremio: LibraryItem[],
  trakt: HistoryItem[],
): string[] {
  const seen = new Set<string>();
  for (const list of marks)
    for (const id of list) if (!/^(\d+$|series:|movie:)/.test(id)) seen.add(id);
  for (const item of stremio)
    if (item.type === "movie" && !item.removed && stremioMovieWatched(item)) seen.add(item._id);
  for (const item of trakt) if (item.type === "movie" && item.imdb) seen.add(item.imdb);
  return [...seen].slice(-MOST);
}

export function isSeenTitle(
  library: Pick<RemoteLibrary, "watched"> | null | undefined,
  id: string,
  imdbId?: string | null,
): boolean {
  const seen = library?.watched;
  return !!seen && (seen.includes(id) || (!!imdbId && seen.includes(imdbId)));
}
