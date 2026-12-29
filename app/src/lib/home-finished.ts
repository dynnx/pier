import { withTimeout } from "./progressive-rows";
import type { Meta } from "./cinemeta";
import type { EBook } from "./ebook/api";
import type { EBookResume } from "./ebook/reader-state";
import type { MangaProgressEntry } from "./manga-progress";
import { cwFinishedRatio, isAnimeCwItem, type LibraryItem } from "./stremio";

/** Something the person finished: a film, a show, a manga or a book. */
export type FinishedThing = {
  /** A show still has to be checked: its last place alone does not say every episode was seen. */
  kind: "film" | "show" | "manga" | "book";
  id: string;
  name: string;
  at: number;
  poster?: string;
  anime?: boolean;
  item?: LibraryItem;
  ebook?: EBook;
};

/** A manga or a book to go on with. */
export type NextRead = {
  kind: "manga" | "book";
  id: string;
  name: string;
  cover?: string;
};

export type FinishedInput = {
  /** Everything with a place or a tick, from this app and from the accounts it is linked to. */
  library: readonly LibraryItem[];
  /** What Continue Watching shows. Whatever is there is not finished. */
  watching: readonly LibraryItem[];
  /** Shows with episodes ticked by hand. */
  ticked: readonly LibraryItem[];
  /** Films played here. A finished one leaves no place, only its tick. */
  played: readonly { id: string; name: string; at: number; watched: boolean }[];
  manga: readonly MangaProgressEntry[];
  books: readonly { ebook: EBook; resume: EBookResume }[];
  disliked: ReadonlySet<string>;
  now: number;
};

/** A book ends a little before the last line: notes and adverts follow the story. */
const BOOK_DONE = 98;
const DAY = 24 * 60 * 60 * 1000;
const TITLE_ID = /^(tt\d|tmdb:|kitsu:|mal:|anilist:|anidb:)/;

const nameKey = (name: string | undefined) =>
  (name ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const idsOf = (item: LibraryItem) => [item._id, ...(item.altIds ?? [])];
const itemKind = (item: LibraryItem) => (item.type === "movie" ? "film" : "show");

function filmDone(item: LibraryItem): boolean {
  const { state } = item;
  if (!state || item.upNext || item.caughtUp || item.waitingForAir) return false;
  if ((state.flaggedWatched ?? 0) > 0) return true;
  const duration = state.duration ?? 0;
  return duration > 0 && (state.timeOffset ?? 0) / duration >= cwFinishedRatio(item);
}

/** A show that was only saved has a place in the library too, and was never begun. */
function showBegun({ state }: LibraryItem): boolean {
  return !!(
    state?.watched ||
    state?.video_id ||
    state?.flaggedWatched ||
    state?.timesWatched ||
    state?.timeWatched
  );
}

/** What was finished, the newest first, each thing once. Shows still need their check. */
export function finishedThings(input: FinishedInput): FinishedThing[] {
  const { now } = input;
  // A clock that runs ahead must not keep one title at the front for good.
  const when = (at: number) => (Number.isFinite(at) && at > 0 && at <= now + DAY ? at : 0);
  const open = new Set(
    input.watching.flatMap((item) => [...idsOf(item), `${itemKind(item)}:${nameKey(item.name)}`]),
  );
  const found: FinishedThing[] = [];
  const ticked = new Set(input.ticked);
  for (const item of [...input.library, ...input.ticked]) {
    if (!item.name || (item.type !== "movie" && item.type !== "series")) continue;
    if (item.removed && !item.temp) continue;
    const kind = itemKind(item);
    if (kind === "film" ? !filmDone(item) : !ticked.has(item) && !showBegun(item)) continue;
    if ([...idsOf(item), `${kind}:${nameKey(item.name)}`].some((id) => open.has(id))) continue;
    if (idsOf(item).some((id) => input.disliked.has(id))) continue;
    found.push({
      kind,
      id: item._id,
      name: item.name,
      at: when(Date.parse(item.state?.lastWatched ?? "") || Date.parse(item._mtime)),
      poster: item.poster,
      anime: isAnimeCwItem(item),
      item,
    });
  }
  for (const film of input.played) {
    if (!film.watched || !film.name || !TITLE_ID.test(film.id)) continue;
    if (open.has(film.id) || open.has(`film:${nameKey(film.name)}`)) continue;
    if (input.disliked.has(film.id)) continue;
    const anime = !/^(tt|tmdb:)/.test(film.id);
    found.push({ kind: "film", id: film.id, name: film.name, at: when(film.at), anime });
  }
  for (const entry of input.manga) {
    if (entry.titleStatus !== "completed" || !entry.title) continue;
    const { id, title, cover, updatedAt } = entry;
    found.push({ kind: "manga", id, name: title, at: when(updatedAt), poster: cover ?? undefined });
  }
  for (const { ebook, resume } of input.books) {
    if ((resume.bookProgress ?? 0) < BOOK_DONE || !ebook.title) continue;
    const at = when(resume.movedAt ?? resume.updatedAt);
    found.push({ kind: "book", id: ebook.id, name: ebook.title, at, poster: ebook.cover, ebook });
  }
  const seen = new Set<string>();
  return found
    .sort((a, b) => b.at - a.at)
    .filter((thing) => {
      const keys = [`${thing.kind}|${thing.id}`, `${thing.kind}:${nameKey(thing.name)}`];
      if (keys.some((key) => seen.has(key))) return false;
      for (const key of keys) seen.add(key);
      return true;
    });
}

/** What is left to watch: each title once, and nothing the person has, saw or said no to. */
export function leftToWatch(
  titles: readonly Meta[],
  own: readonly LibraryItem[],
  leaveOut: (meta: Meta) => boolean,
  limit = 24,
): Meta[] {
  const type = (value: string) => (value === "movie" ? "movie" : "series");
  const seen = new Set(
    own.flatMap((item) => [...idsOf(item), `${type(item.type)}:${nameKey(item.name)}`]),
  );
  return titles
    .filter((meta) => {
      const keys = [meta.id, `${type(meta.type)}:${nameKey(meta.name) || meta.id}`];
      if (meta.imdb_id) keys.push(meta.imdb_id);
      if (meta.adult || keys.some((key) => seen.has(key)) || leaveOut(meta)) return false;
      for (const key of keys) seen.add(key);
      return true;
    })
    .slice(0, limit);
}

/** What is left to read, without anything already begun, finished or put aside. */
export function leftToRead(
  reads: readonly NextRead[],
  known: readonly { id: string; name: string }[],
  limit = 8,
): NextRead[] {
  const seen = new Set(known.flatMap(({ id, name }) => [id, `known:${nameKey(name)}`]));
  return reads
    .filter(({ kind, id, name }) => {
      const title = nameKey(name) || id;
      if (seen.has(id) || seen.has(`known:${title}`) || seen.has(`${kind}:${title}`)) return false;
      seen.add(id).add(`${kind}:${title}`);
      return true;
    })
    .slice(0, limit);
}

/** One row of both: something to read after every two posters, or first after something read. */
export function inTurns<T, R>(watch: readonly T[], reads: readonly R[], readFirst: boolean) {
  const out: (T | R)[] = [];
  const left = [...reads];
  watch.forEach((item, i) => {
    if (readFirst && left.length) out.push(left.shift()!);
    out.push(item);
    if (!readFirst && i % 2 === 1 && left.length) out.push(left.shift()!);
  });
  return [...out, ...left];
}

/** A source that takes longer than this is left out, so one slow site never holds the row up. */
const PATIENCE_MS = 15_000;

/** The answer, or `other` when it fails or takes too long. */
export const inTime = <T>(work: Promise<T>, other: T, ms = PATIENCE_MS): Promise<T> =>
  withTimeout(work, ms).catch(() => other);
