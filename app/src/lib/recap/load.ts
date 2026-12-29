import type { Meta } from "@/lib/cinemeta";
import { lastTickedAt } from "@/lib/manual-watched";
import { nextAnimeEntry, previousAnimeEntry } from "@/lib/providers/anime-entry";
import { lastPlayedEpisode } from "@/lib/resume";
import { fetchEpisodeList, isAnimeId } from "@/lib/series-episodes";
import type { RecapEntry } from "./build";

const MOST_ENTRIES = 10;

/** When this person last watched any of these on this device, or 0. */
export function lastSeenAt(ids: Array<string | null | undefined>): number {
  let last = 0;
  for (const id of new Set(ids)) {
    if (id) last = Math.max(last, lastTickedAt(id), lastPlayedEpisode(id)?.t ?? 0);
  }
  return last;
}

type Sources = {
  list: (id: string) => Promise<RecapEntry["episodes"]>;
  previous: (id: string) => Promise<{ id: string } | null>;
  next: (id: string) => Promise<{ id: string } | null>;
  /** Something of this entry was watched, as far as this device knows. */
  seen: (id: string) => boolean;
};

/**
 * The episode lists a recap needs. An anime names every season an entry of its own, so its earlier
 * and later ones are looked up: the ones with something watched, and one more after the last of
 * them, which says that the story goes on. A list that cannot be had is left out, never guessed.
 */
export async function recapEntries(id: string, sources: Sources): Promise<RecapEntry[]> {
  const read = async (entry: string): Promise<RecapEntry> => ({
    id: entry,
    episodes: await sources.list(entry).catch(() => []),
  });
  if (!isAnimeId(id)) return [await read(id)];
  const known = new Set([id]);
  const walk = async (step: Sources["next"], stopAtUnseen: boolean) => {
    const found: string[] = [];
    let cursor = id;
    while (found.length < MOST_ENTRIES) {
      const link = await step(cursor).catch(() => null);
      if (!link || known.has(link.id)) break;
      known.add(link.id);
      found.push(link.id);
      if (stopAtUnseen && !sources.seen(link.id)) break;
      cursor = link.id;
    }
    return found;
  };
  const before = await walk(sources.previous, false);
  const after = await walk(sources.next, true);
  const ids = [...before.reverse().filter(sources.seen), id, ...after];
  return Promise.all(ids.map(read));
}

export function loadRecap(params: {
  meta: Meta;
  id: string;
  imdbId: string | null;
  tmdbKey: string;
  /** A connected list service may know of episodes this device does not. */
  elsewhere: boolean;
  signal: AbortSignal;
}): Promise<RecapEntry[]> {
  const { meta, id, imdbId, tmdbKey, elsewhere, signal } = params;
  const wide = elsewhere || lastSeenAt([imdbId]) > 0;
  return recapEntries(id, {
    list: (entry) =>
      fetchEpisodeList(
        { ...meta, id: entry, type: "series", videos: entry === meta.id ? meta.videos : undefined },
        { tmdbKey, signal },
      ),
    previous: previousAnimeEntry,
    next: nextAnimeEntry,
    seen: (entry) => wide || lastSeenAt([entry]) > 0,
  });
}
