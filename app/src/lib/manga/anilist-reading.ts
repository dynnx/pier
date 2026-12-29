import type { AnilistListGroup } from "@/lib/anilist/types";
import { removeMangaProgressEntry, type MangaProgressEntry } from "@/lib/manga-progress";
import { toListing, type MangaListing } from "./directory";
import {
  continueReading,
  linkOf,
  placesFor,
  type IsComic,
  type ReadingCard,
} from "./reading-links";
import { mangaTitleKey } from "./title";

// The Continue reading row: places in Harbor, with what AniList says is being read.

export type AnilistReading = {
  listing: MangaListing;
  /** Chapters read, by AniList's count. */
  progress: number;
  /** Milliseconds. */
  updatedAt: number;
};

export type ReadingItem =
  | ({ kind: "local" } & ReadingCard)
  | { kind: "anilist"; reading: AnilistReading };

/** What AniList lists as being read that still has a chapter to go. */
export function anilistReading(groups: AnilistListGroup[]): AnilistReading[] {
  return groups
    .filter((group) => group.status === "CURRENT" || group.status === "REPEATING")
    .flatMap((group) => group.entries)
    .filter(({ progress, media }) => !media.chapters || progress < media.chapters)
    .map((entry) => ({
      listing: toListing(entry.media),
      progress: entry.progress,
      updatedAt: (entry.updatedAt ?? 0) * 1000,
    }));
}

/** The AniList titles on the reader's lists and among what is followed, read or not. */
export function knownTitles(
  groups: AnilistListGroup[],
  follows: Iterable<{ id: string; title: string }>,
): MangaListing[] {
  return [
    ...groups.flatMap((group) => group.entries).map((entry) => toListing(entry.media)),
    ...[...follows].flatMap((one) => linkOf(one) ?? []),
  ];
}

const chapterOf = (entry: MangaProgressEntry): number => Number(entry.chapterNumber) || 0;

/** One card a series, newest first. Under both, the place that is further along wins. */
export function mergeReading(
  progress: MangaProgressEntry[],
  anilist: AnilistReading[],
  hidden: Readonly<Record<string, number>> = {},
  isComic?: IsComic,
  others: readonly MangaListing[] = [],
): ReadingItem[] {
  let local = continueReading(progress, [...others, ...anilist.map((one) => one.listing)], isComic);
  const cards: Array<{ at: number; item: ReadingItem }> = [];
  for (const reading of anilist) {
    const { listing } = reading;
    const names = new Set([listing.title, ...listing.altTitles].map(mangaTitleKey).filter(Boolean));
    const here =
      local.find(
        ({ entry, listing: own }) => own.id === listing.id && entry.titleStatus !== "completed",
      ) ??
      local.find(({ entry, listing: own }) =>
        own.id
          ? own.id === listing.id
          : isComic?.(entry) !== true && names.has(mangaTitleKey(entry.title)),
      );
    if (here && reading.progress <= chapterOf(here.entry)) continue;
    if (hidden[listing.id] === reading.progress) continue;
    // Another copy on the card may be further than AniList: then that is the place to read on at.
    const further = here?.heads
      .filter((one) => chapterOf(one) >= reading.progress && chapterOf(one) > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (here && further) {
      local = local.map((one) => (one === here ? { ...here, entry: further } : one));
      continue;
    }
    if (here) local = local.filter((one) => one !== here);
    cards.push({ at: reading.updatedAt, item: { kind: "anilist", reading } });
  }
  for (const card of local) {
    // The copy read last may have come without a cover.
    const entry = card.entry.cover ? card.entry : { ...card.entry, cover: card.listing.cover };
    if (entry.titleStatus !== "completed" && (entry.chapterId || entry.chapterNumber))
      cards.push({ at: entry.updatedAt, item: { kind: "local", ...card, entry } });
  }
  return cards.sort((a, b) => b.at - a.at).map((card) => card.item);
}

/**
 * What goes when a card is taken off the row: the places of every copy it stands for, or the next
 * copy would come up in its stead, and AniList's word on the title. Read chapters stay ticked.
 */
export function cardRemoval(
  { listing, places }: ReadingCard,
  anilist: AnilistReading[],
): { ids: string[]; reading: AnilistReading | undefined } {
  return {
    ids: [...new Set(places.map((one) => one.id))],
    reading: anilist.find((one) =>
      listing.id > 0 ? one.listing.id === listing.id : placesFor(one.listing, places).length > 0,
    ),
  };
}

/** Takes a card off the row. Returns what AniList has of it, which is still to be hidden. */
export function takeOffRow(
  pid: string,
  card: ReadingCard,
  anilist: AnilistReading[],
): AnilistReading | undefined {
  const { ids, reading } = cardRemoval(card, anilist);
  for (const id of ids) removeMangaProgressEntry(pid, id);
  return reading;
}

const HIDDEN_KEY = "harbor.manga.anilist-hidden.v1.";

export function hiddenReading(pid: string): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY + pid) || "{}");
    return raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** Keeps a title off the row until AniList moves it on. */
export function hideReading(pid: string, { listing, progress }: AnilistReading): void {
  try {
    localStorage.setItem(
      HIDDEN_KEY + pid,
      JSON.stringify({ ...hiddenReading(pid), [listing.id]: progress }),
    );
  } catch {
    /* it is back next time */
  }
}
