import type { Meta } from "@/lib/cinemeta";
import { readLists } from "@/lib/custom-lists";
import { keepForKids } from "@/lib/kids-rating";
import {
  fetchEpisodeList,
  fetchSeasonEpisodeCounts,
  fetchSeasonEpisodes,
  isAnimeId,
} from "@/lib/series-episodes";
import type { PlayEpisode } from "@/lib/view";
import { readLocalEntries } from "@/lib/watchlist";
import { hydrateLibraryMeta } from "@/views/library/hydrate-meta";
import type { LookUp, Title } from "./build";
import { metaOf } from "./guide";
import type { OwnSource, Slot } from "./schedule";

/** Pier's own metadata: the add-ons and services the person chose, with their caches. */
export const lookUpWith = (tmdbKey: string): LookUp => ({
  meta: (id, type) => hydrateLibraryMeta(id, type, tmdbKey || null),
  counts: (meta) => fetchSeasonEpisodeCounts(meta, { tmdbKey }),
  season: (meta, season) => fetchSeasonEpisodes(meta, season, { tmdbKey }),
  all: (meta) => fetchEpisodeList(meta, { tmdbKey }),
});

type Held = { id: string; type?: string; name: string; poster?: string };
const toTitles = (held: Iterable<Held>): Title[] =>
  [...held].flatMap(({ id, type, name, poster }) =>
    type === "movie" || type === "series" ? [{ id, type, name, poster }] : [],
  );

/** What the source holds now; null when the list is gone. */
export function sourceTitles(source: OwnSource, favorites: Iterable<Held>): Title[] | null {
  if (source.kind === "favorites") return toTitles(favorites);
  if (source.kind === "watchlist") return toTitles(readLocalEntries());
  if (source.kind === "titles") return null;
  const list = readLists().find((one) => one.id === source.list);
  return list ? toTitles(list.items) : null;
}

/** A child's channel only gets what suits their age. */
export async function forAge(titles: Title[], tmdbKey: string, age: number | null) {
  if (age === null) return titles;
  const left = await keepForKids(tmdbKey, titles as Meta[], age);
  const ids = new Set(left.map((meta) => meta.id));
  return titles.filter((title) => ids.has(title.id));
}

/** The title and episode of a slot, as Pier's source choice wants them. */
export async function toPlay(
  slot: Slot,
  tmdbKey: string,
): Promise<{ meta: Meta; episode?: PlayEpisode }> {
  const look = lookUpWith(tmdbKey);
  const plain = metaOf(slot.item);
  const found = await look.meta(plain.id, slot.item.t).catch(() => null);
  const meta: Meta = { ...plain, ...found, id: plain.id, name: found?.name || plain.name };
  if (slot.season === undefined || slot.episode === undefined) return { meta };
  // The seasons of an anime are counted another way when only one is asked for.
  const asked = isAnimeId(meta.id) ? look.all(meta) : look.season(meta, slot.season);
  const episodes = (await asked.catch(() => [])).filter((one) => one.season === slot.season);
  return {
    meta,
    episode: episodes.find((one) => one.episode === slot.episode) ??
      // A season that doesn't count from 1.
      episodes[slot.episode - 1] ?? { season: slot.season, episode: slot.episode },
  };
}
