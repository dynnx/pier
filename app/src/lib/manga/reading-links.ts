import { setItemWithRecovery } from "@/lib/storage-recovery";
import type { MangaProgressEntry } from "@/lib/manga-progress";
import type { MangaListing } from "./directory";
import { mangaTitleKey } from "./title";

// Which catalogue entry a source's copy of a title belongs to. One title read in
// two sources is one series: its newest reading place wins, wherever it was.
const KEY = "harbor.manga.listings.v1";
const CAP = 400;

type Links = Record<string, MangaListing>;

// Asked for once per title of a library, so the text is only taken apart when it changed.
let known: { text: string | null; links: Links } = { text: null, links: {} };

function read(): Links {
  const text = localStorage.getItem(KEY);
  if (text === known.text) return known.links;
  let links: Links = {};
  try {
    const raw: unknown = JSON.parse(text || "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) links = raw as Links;
  } catch {
    /* starts over */
  }
  known = { text, links };
  return links;
}

/** "al::123" says which title it is by itself; a whole library of those needs no links. */
const cataloguedKey = (id: string): string | null => /^al::(\d+)$/.exec(id)?.[1] ?? null;

export function linkListing(mangaId: string, listing: MangaListing): void {
  const links = read();
  if (links[mangaId]?.key === listing.key) return;
  // Synopses are long and come back with the listing; the card needs none.
  const { synopsis: _synopsis, ...card } = listing;
  const entries = Object.entries(links).filter(([id]) => id !== mangaId);
  entries.push([mangaId, { ...card, altTitles: card.altTitles.slice(0, 6) }]);
  try {
    setItemWithRecovery(KEY, JSON.stringify(Object.fromEntries(entries.slice(-CAP))));
  } catch {
    /* a card that can't be linked still opens by its title */
  }
}

export function linkedListing(mangaId: string): MangaListing | null {
  return read()[mangaId] ?? null;
}

/** The same for a title kept in a list, which may say by its id alone which one it is. */
export function linkOf(entry: {
  id: string;
  title: string;
  altTitle?: string;
  cover?: string;
}): MangaListing | null {
  const own = cataloguedKey(entry.id);
  return (
    read()[entry.id] ??
    (own
      ? {
          key: `a:${own}`,
          id: Number(own),
          title: entry.title,
          altTitles: entry.altTitle ? [entry.altTitle] : [],
          cover: entry.cover,
          genres: [],
        }
      : null)
  );
}

export function linkedListings(): Readonly<Record<string, MangaListing>> {
  return read();
}

/** The ids sources know a series by, newest first. */
export function linkedIds(listingKey: string): string[] {
  return Object.entries(read())
    .filter(([, listing]) => listing.key === listingKey)
    .map(([id]) => id)
    .reverse();
}

/** The reader's places in one series, newest first, from every source it was read in. */
export function placesFor(
  listing: MangaListing,
  progress: MangaProgressEntry[],
): MangaProgressEntry[] {
  const links = read();
  const keys = new Set([listing.title, ...listing.altTitles].map(mangaTitleKey).filter(Boolean));
  return progress
    .filter((entry) => {
      const link = links[entry.id];
      if (link) return link.key === listing.key;
      const own = cataloguedKey(entry.id);
      if (own) return listing.key === `a:${own}`;
      return listing.key === `s:${entry.id}` || keys.has(mangaTitleKey(entry.title));
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** One series of the Continue reading row. */
export type ReadingCard = {
  /** The place to read on at. */
  entry: MangaProgressEntry;
  listing: MangaListing;
  /** Every saved place the card stands for, `entry` among them. */
  places: MangaProgressEntry[];
  /** The newest place of each copy that is a card of its own but for its name. */
  heads: MangaProgressEntry[];
};

/** Whether only comics sources have a title. Undefined when nobody can say. */
export type IsComic = (entry: MangaProgressEntry) => boolean | undefined;

/** The source a place was read in, and the title's id there. Null when it can't be told. */
function copyOf(entry: {
  id: string;
  sourceId?: string;
}): { source: string; local: string } | null {
  if (/^(mangaupdates|manga-share|anilist|mal):[^:]/.test(entry.id)) return null;
  const at = entry.id.indexOf("::");
  const source = at > 0 ? entry.id.slice(0, at) : entry.sourceId;
  if (!source || source === "all" || source === "al") return null;
  return { source, local: at > 0 ? entry.id.slice(at + 2) : entry.id };
}

type Copy = { id: string; sourceId?: string };

function bySource(copies: Copy[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const one of copies) {
    const copy = copyOf(one);
    if (copy) out.set(copy.source, (out.get(copy.source) ?? new Set()).add(copy.local));
  }
  return out;
}

/** Two titles of one source are two manga, whatever they are called. */
const twoInOneSource = (copies: Copy[]): boolean =>
  [...bySource(copies).values()].some((ids) => ids.size > 1);

/** Whether a source that is known to have the title under one id has these under another. */
function elsewhere(known: Copy[], copies: Copy[]): boolean {
  const held = bySource(known);
  return copies.some((one) => {
    const copy = copyOf(one);
    const ids = copy && held.get(copy.source);
    return !!ids && !ids.has(copy.local);
  });
}

const finished = (entry: MangaProgressEntry): boolean => entry.titleStatus === "completed";

/** The place read last. One without a chapter says nothing. */
function headOf(heads: MangaProgressEntry[]): MangaProgressEntry {
  const sorted = [...heads].sort((a, b) => b.updatedAt - a.updatedAt);
  return sorted.find((one) => one.chapterId || one.chapterNumber) ?? sorted[0];
}

/**
 * A title as it is written, but for case, spaces and wide letters. Unlike mangaTitleKey it keeps
 * vowel signs, "!!" beside "!!!" and "×××", which are all that tells some manga apart.
 */
const writtenTitle = (title: string): string =>
  title
    .replace(/[\uFF00-\uFFEF]+/g, (wide) => wide.normalize("NFKC"))
    .normalize("NFC")
    .toLowerCase()
    .replace(/\s+/g, "");

/** An id of only digits names no source: whether it had comics can't be told. */
const nameless = (entry: MangaProgressEntry): boolean => /^\d+$/.test(copyOf(entry)?.source ?? "");

/**
 * A copy known to be an AniList title takes in the copies nobody has matched yet, by their main title.
 * A card too many is a small fault and a manga that is hidden a big one, so whatever is in doubt
 * stays apart: another manga of that name, two titles of one source, comics, and anything finished.
 */
function joinByName(
  groups: ReadingCard[],
  others: readonly MangaListing[],
  isComic?: IsComic,
): ReadingCard[] {
  // The AniList titles that go by a name. Their other names count for nothing here.
  const main = new Map<string, Set<string>>();
  const linked = new Map<string, Array<{ id: string }>>();
  const learn = (listing: MangaListing, title = listing.title) => {
    if (listing.id > 0)
      for (const name of [listing.title, title].map(writtenTitle))
        main.set(name, (main.get(name) ?? new Set()).add(listing.key));
  };
  for (const group of groups) for (const one of group.places) learn(group.listing, one.title);
  for (const listing of others) learn(listing);
  for (const [id, listing] of Object.entries(read())) {
    learn(listing);
    linked.set(listing.key, [...(linked.get(listing.key) ?? []), { id }]);
  }

  const series = new Map(
    groups
      .filter((one) => one.listing.id > 0 && !one.places.some((e) => finished(e) || isComic?.(e)))
      .map((one) => [one.listing.key, one]),
  );
  const named = new Map<ReadingCard, ReadingCard[]>();
  for (const group of groups) {
    const { places } = group;
    const written = writtenTitle(places[0].title);
    if (
      places.some(
        (one) =>
          linkOf(one) ||
          finished(one) ||
          writtenTitle(one.title) !== written ||
          nameless(one) ||
          (isComic && isComic(one) !== false),
      ) ||
      // The title's page couldn't find it again.
      !mangaTitleKey(places[0].title)
    )
      continue;
    const keys = [...(main.get(written) ?? [])];
    const own = keys.length === 1 ? series.get(keys[0]) : undefined;
    if (own) named.set(own, [...(named.get(own) ?? []), group]);
  }

  const out = new Set(groups);
  for (const [own, copies] of named) {
    const places = copies.flatMap((group) => group.places);
    if (twoInOneSource(places)) continue;
    if (elsewhere([...(linked.get(own.listing.key) ?? []), ...own.places], places)) continue;
    own.places.push(...places);
    for (const group of copies) {
      own.heads.push(group.entry);
      out.delete(group);
    }
  }
  return [...out];
}

/**
 * One card per series for the Continue reading row, newest first. `others` are the AniList
 * titles known besides, read or not. Only for showing: every copy keeps its own place in the store.
 */
export function continueReading(
  progress: MangaProgressEntry[],
  others: readonly MangaListing[] = [],
  isComic?: IsComic,
): ReadingCard[] {
  const groups = new Map<string, ReadingCard>();
  for (const entry of [...progress].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const link = linkOf(entry);
    const listing = link ?? {
      key: `s:${entry.id}`,
      id: 0,
      title: entry.title,
      altTitles: [],
      cover: entry.cover,
      genres: [],
    };
    const key = link ? listing.key : mangaTitleKey(entry.title) || listing.key;
    const held = groups.get(key);
    if (held) held.places.push(entry);
    else groups.set(key, { entry, listing, places: [entry], heads: [entry] });
  }
  return joinByName([...groups.values()], others, isComic)
    .map(({ listing, places, heads }) => {
      const entry = headOf(heads);
      const cover = listing.cover ?? entry.cover ?? heads.find((one) => one.cover)?.cover;
      // Its page has to find the joined copies again, by the names they go under.
      const names = new Map(
        [listing.title, ...listing.altTitles].map((name) => [mangaTitleKey(name), name]),
      );
      const altTitles = [...listing.altTitles];
      for (const { title } of heads.length > 1 ? heads : []) {
        if (names.has(mangaTitleKey(title))) continue;
        names.set(mangaTitleKey(title), title);
        altTitles.push(title);
      }
      return { entry, listing: { ...listing, altTitles, cover }, places, heads };
    })
    .sort((a, b) => b.entry.updatedAt - a.entry.updatedAt);
}
