import type { Meta } from "./cinemeta";
import { get } from "./providers/tmdb/tmdb-client";
import { tmdbIdFromImdb } from "./providers/tmdb/tmdb-imdb-resolve";

/** TMDB ranks "NR" below G, so a list that only says "up to PG" has films without a rating in it. */
export const LOWEST_FILM = "G";

/** From which age a rating suits a child. */
const FROM_START = 0;
const FROM_SEVEN = 7;
const GROWN_UP = Infinity;
const FILMS: Record<string, number> = {
  G: FROM_START,
  PG: FROM_SEVEN,
  "PG-13": GROWN_UP,
  R: GROWN_UP,
  "NC-17": GROWN_UP,
};
const SHOWS: Record<string, number> = {
  "TV-Y": FROM_START,
  "TV-G": FROM_START,
  "TV-Y7": FROM_SEVEN,
  "TV-PG": FROM_SEVEN,
  "TV-14": GROWN_UP,
  "TV-MA": GROWN_UP,
};
/** TMDB's genres Kids and Family, which let a show without a US rating into a row. */
const KIDS = 10762;
const FAMILY = 10751;
/** Horror and thrillers are never a child's, whatever their rating. */
const NEVER = [27, 53];
const NEVER_NAMED = /^(horror|thriller)$/i;
const UNSAFE_GENRES = /^(action|biography|crime|history|horror|romance|thriller|war)$/i;
const AT_ONCE = 6;

type Title = Pick<Meta, "id" | "type" | "genres" | "adult">;

/** The age a title is for, or for one without a rating the age from which a row may have it. */
type Found = { from: number } | { unrated: number };

/** What is known, for as long as Pier runs. A failed answer is not kept. */
const known = new Map<string, Found>();
/**
 * Films TMDB itself listed up to a child's rating, with the age that was asked for. It lists a film
 * with two US ratings by the lower one, so this only saves a list the look-up of every film in it.
 */
const listed = new Map<string, number>();

/** A film and a show may have the same number, so a number alone goes with what it is. */
const keyOf = ({ id, type }: Title): string =>
  /^(tmdb:)?\d+$/.test(id) ? `${type === "movie" ? "movie" : "tv"}:${id}` : id;

/** Films from a list that TMDB already kept to the ratings for this age. */
export function noteForKids<T extends Title>(metas: T[], age: number): T[] {
  for (const meta of metas)
    listed.set(keyOf(meta), Math.min(age, listed.get(keyOf(meta)) ?? GROWN_UP));
  return metas;
}

function byRating(ratings: Record<string, number>, said: (string | undefined)[]): Found | null {
  const ages = said.map((one) => ratings[one?.trim().toUpperCase() ?? ""]).filter((a) => a != null);
  return ages.length === 0 ? null : { from: Math.max(...ages) };
}

async function lookUp(key: string, title: Title): Promise<Found | null> {
  const full = title.id.startsWith("tt")
    ? await tmdbIdFromImdb(key, title.id.split(":")[0], title.type === "movie" ? "movie" : "series")
    : title.id;
  const [, kind, id] =
    /^(?:tmdb:)?(?:(movie|tv):)?(\d+)$/.exec(full ?? "") ?? ([] as (string | undefined)[]);
  if (!id) return full === null ? null : { unrated: GROWN_UP };
  type Genres = { genres?: { id: number }[] };
  const never = (one: Genres) => one.genres?.some((genre) => NEVER.includes(genre.id));
  if ((kind ?? (title.type === "movie" ? "movie" : "tv")) === "movie") {
    const film = await get<
      Genres & {
        release_dates?: {
          results?: { iso_3166_1: string; release_dates?: { certification?: string }[] }[];
        };
      }
    >(key, `movie/${id}`, { append_to_response: "release_dates" });
    if (!film) return null;
    if (never(film)) return { from: GROWN_UP };
    const said = (film.release_dates?.results ?? [])
      .filter((one) => one.iso_3166_1 === "US")
      .flatMap((one) => (one.release_dates ?? []).map((date) => date.certification));
    return byRating(FILMS, said) ?? { unrated: GROWN_UP };
  }
  const show = await get<
    Genres & { content_ratings?: { results?: { iso_3166_1: string; rating?: string }[] } }
  >(key, `tv/${id}`, { append_to_response: "content_ratings" });
  if (!show) return null;
  if (never(show)) return { from: GROWN_UP };
  const us = (show.content_ratings?.results ?? []).filter((one) => one.iso_3166_1 === "US");
  const genres = show.genres?.map((genre) => genre.id) ?? [];
  const unrated = genres.includes(KIDS)
    ? FROM_START
    : genres.includes(FAMILY)
      ? FROM_SEVEN
      : GROWN_UP;
  return (
    byRating(
      SHOWS,
      us.map((one) => one.rating),
    ) ?? { unrated }
  );
}

const neverByName = ({ adult, genres }: Title): boolean =>
  !!adult || !!genres?.some((genre) => NEVER_NAMED.test(genre.trim()));

/** Without a TMDB key no rating can be known. */
async function find(key: string, title: Title): Promise<Found> {
  if (neverByName(title)) return { from: GROWN_UP };
  if (!key) return { unrated: GROWN_UP };
  const before = known.get(keyOf(title));
  if (before) return before;
  const found = await lookUp(key, title).catch(() => null);
  if (found) known.set(keyOf(title), found);
  return found ?? { unrated: GROWN_UP };
}

function byGenres(genres: string[] = []): boolean {
  return (
    !genres.some((genre) => UNSAFE_GENRES.test(genre.trim())) &&
    (genres.includes("Family") || (genres.includes("Animation") && genres.includes("Comedy")))
  );
}

/** What a title's page goes by: one that is too old stays shut, an unknown one asks a grown-up. */
export type KidWord = "fits" | "old" | "unknown";

/** Whether a child of this age may see a title. Every page and start of a film asks here. */
export async function kidWord(key: string, title: Title, age: number): Promise<{ word: KidWord }> {
  const found = await find(key, title);
  if ("from" in found) return { word: found.from <= age ? "fits" : "old" };
  return { word: "unknown" };
}

/**
 * Whether a list Pier fills itself may lead to a title: a children's show may be there without a
 * rating, and without a key a film too.
 */
async function mayList(key: string, title: Title, age: number): Promise<boolean> {
  const noted = listed.get(keyOf(title)) ?? GROWN_UP;
  if (key && noted <= age && !known.has(keyOf(title)) && !neverByName(title)) return true;
  const found = await find(key, title);
  if ("from" in found) return found.from <= age;
  return key ? found.unrated <= age : byGenres(title.genres);
}

/**
 * Titles of unknown rating that the parent PIN opened: until they were watched (see kid-viewing),
 * another profile opens or Pier closes.
 */
let opened = { profile: "", ids: new Set<string>() };
const openedWatchers = new Set<() => void>();

export function watchOpened(watcher: () => void): () => void {
  openedWatchers.add(watcher);
  return () => void openedWatchers.delete(watcher);
}

if (typeof window !== "undefined")
  window.addEventListener("harbor:active-profile-changed", () => {
    opened = { profile: "", ids: new Set() };
  });

export function openForKid(profile: string, title: Title): void {
  if (opened.profile !== profile) opened = { profile, ids: new Set() };
  opened.ids.add(keyOf(title));
}

/** Whether it was open. */
export function closeForKid(title: Title): boolean {
  if (!opened.ids.delete(keyOf(title))) return false;
  for (const watcher of openedWatchers) watcher();
  return true;
}

export const openedForKid = (profile: string, title: Title): boolean =>
  opened.profile === profile && opened.ids.has(keyOf(title));

async function sift<T>(all: T[], stays: (one: T) => Promise<boolean>): Promise<T[]> {
  const keeps: boolean[] = [];
  let next = 0;
  const work = async () => {
    for (let at = next++; at < all.length; at = next++) keeps[at] = await stays(all[at]);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return all.filter((_, at) => keeps[at]);
}

/** For lists that can't be asked for by rating: a collection, a search, titles like this one. */
export const keepForKids = (key: string, metas: Meta[], age: number): Promise<Meta[]> =>
  sift(metas, (meta) => mayList(key, meta, age));

/**
 * For what was saved or watched: only a title known to be too old is left out of the view. One that
 * was only `suggested` has to suit the child, as in every other list.
 */
export const leaveOutOld = <T extends { meta: Meta; suggested?: boolean }>(
  key: string,
  all: T[],
  age: number,
) =>
  sift(all, async (one) =>
    one.suggested
      ? mayList(key, one.meta, age)
      : (await kidWord(key, one.meta, age)).word !== "old",
  );
