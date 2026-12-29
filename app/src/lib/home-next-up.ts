import { ebookAdaptations, recommendedEBooks, type EBook, type EBookAdaptation } from "./ebook/api";
import { isCardAnimeId } from "./card-anime";
import { meta as cinemetaMeta, type Meta } from "./cinemeta";
import { inTime, type FinishedThing, type NextRead } from "./home-finished";
import { resolveAnimeSourceReading } from "./manga/anime-adaptation";
import { listingId } from "./manga/catalogue-title";
import {
  fetchListing,
  findListing,
  recommendedListings,
  type MangaListing,
} from "./manga/directory";
import { mangaAdaptation } from "./manga/related";
import { animeKitsuMeta } from "./providers/anime-kitsu-addon";
import { externalToKitsu } from "./providers/anime-mapping";
import { kitsuRelated, parseKitsuId } from "./providers/kitsu";
import { tmdbCollection, tmdbDetails, tmdbImdbId } from "./providers/tmdb";
import { loadMoreLikeThis } from "./recommendations";
import { searchCinemeta } from "./search";
import { isSeriesFinished } from "./watchlist-series-finished";

/** What there is after a finished thing, the closest first. */
export type NextUp = { watch: Meta[]; reads: NextRead[] };

export type NextUpOptions = {
  tmdbKey: string;
  /** What this profile may see. */
  anime: boolean;
  manga: boolean;
  books: boolean;
};

const NOTHING: NextUp = { watch: [], reads: [] };
const MOST_ADAPTED = 3;
const MOST_BOOKS = 10;

const titleKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

const mangaRead = (listing: MangaListing): NextRead => ({
  kind: "manga",
  id: listingId(listing),
  name: listing.title,
  cover: listing.cover,
});
const bookRead = (book: EBook): NextRead => ({
  kind: "book",
  id: book.id,
  name: book.title,
  cover: book.cover,
});

/** AniList's own page of a manga, or null: also for one that is for adults only. */
const safeListing = (id: number) => inTime(fetchListing(id), null);

const animeMeta = (id: number, name: string, format?: string, poster?: string): Meta => ({
  id: `anilist:${id}`,
  type: format === "MOVIE" ? "movie" : "series",
  name,
  poster,
  animeFormat: format,
});

async function kitsuIdOf(id: string): Promise<number | null> {
  const own = parseKitsuId(id);
  if (own != null) return own;
  const [, source, number] = /^(anilist|mal|anidb):(\d+)/.exec(id) ?? [];
  return source ? inTime(externalToKitsu(source, Number(number)), null) : null;
}

/** The next parts of the same story: later films of a series, or an anime's next season. */
async function nextParts(seed: Meta, kitsu: number | null, tmdbKey: string): Promise<Meta[]> {
  if (kitsu != null) {
    const related = await inTime(kitsuRelated(kitsu), []);
    return related.filter(({ role }) => role === "sequel").map(({ meta }) => meta);
  }
  if (!tmdbKey || seed.type !== "movie") return [];
  const detail = await inTime(tmdbDetails(tmdbKey, seed), null);
  if (!detail?.collection) return [];
  const parts = (await inTime(tmdbCollection(tmdbKey, detail.collection.id), null))?.parts ?? [];
  const key = titleKey(seed.name);
  const here = parts.findIndex((part) => part.id === seed.id || titleKey(part.name) === key);
  const now = Date.now();
  return here < 0
    ? []
    : parts
        .slice(here + 1)
        .filter((part) => !!part.releaseDate && Date.parse(part.releaseDate) <= now);
}

async function similar(seed: Meta, kitsu: number | null, tmdbKey: string): Promise<Meta[]> {
  const asked = kitsu != null ? { ...seed, id: `kitsu:${kitsu}` } : seed;
  return inTime(loadMoreLikeThis(asked, tmdbKey || null), []);
}

async function afterWatching(thing: FinishedThing, options: NextUpOptions): Promise<NextUp> {
  const { tmdbKey } = options;
  const type = thing.kind === "film" ? "movie" : "series";
  const seed: Meta = { id: thing.id, type, name: thing.name, poster: thing.poster };
  const anime = isCardAnimeId(thing.id);
  const kitsu = anime ? await kitsuIdOf(thing.id) : null;
  const reading = async (): Promise<NextRead[]> => {
    if (!anime || (!options.manga && !options.books)) return [];
    const source = await inTime(resolveAnimeSourceReading(thing.id, null, thing.name), null);
    if (!source || (source.kind === "manga" ? !options.manga : !options.books)) return [];
    const listing = await safeListing(source.node.anilistId);
    if (!listing) return [];
    if (source.kind === "ebook")
      return [{ ...mangaRead(listing), kind: "book", id: `anilist:${listing.id}` }];
    const more = await inTime(recommendedListings(listing.id), []);
    return [listing, ...more.slice(0, 4)].map(mangaRead);
  };
  const [parts, alike, reads] = await Promise.all([
    nextParts(seed, kitsu, tmdbKey),
    similar(seed, kitsu, tmdbKey),
    reading(),
  ]);
  return { watch: [...parts, ...alike], reads };
}

async function afterManga(thing: FinishedThing, options: NextUpOptions): Promise<NextUp> {
  const alike = async (): Promise<NextRead[]> => {
    if (!options.manga) return [];
    const own = /^al::(\d+)$/.exec(thing.id);
    const listing = await (own
      ? safeListing(Number(own[1]))
      : inTime(findListing([thing.name]), null));
    return listing ? (await inTime(recommendedListings(listing.id), [])).map(mangaRead) : [];
  };
  const adapted = async (): Promise<Meta[]> => {
    if (!options.anime) return [];
    const found = await inTime(mangaAdaptation(thing.name), null);
    if (!found) return [];
    const meta = animeMeta(found.anilistId, found.title, found.format, found.cover);
    return [meta, ...(await similar(meta, await kitsuIdOf(meta.id), options.tmdbKey))];
  };
  const [reads, watch] = await Promise.all([alike(), adapted()]);
  return { watch, reads };
}

/** A film or show made from a book, found by its exact name. A near miss is another title. */
async function screenVersion({ title, year }: EBookAdaptation): Promise<Meta[]> {
  const found = await inTime(searchCinemeta(title), { movies: [], series: [] });
  const key = titleKey(title);
  const match = [...found.movies, ...found.series].find(
    (meta) =>
      titleKey(meta.name) === key &&
      (!year || Math.abs(Number.parseInt(meta.releaseInfo ?? "", 10) - year) <= 1),
  );
  return match ? [match] : [];
}

async function afterBook({ ebook }: FinishedThing, options: NextUpOptions): Promise<NextUp> {
  if (!ebook) return NOTHING;
  const none = { manga: [], anime: [], liveAction: [] };
  const [made, books] = await Promise.all([
    inTime(ebookAdaptations(ebook), none),
    options.books ? inTime(recommendedEBooks(ebook), []) : [],
  ]);
  const anime = options.anime
    ? made.anime.flatMap(({ anilistId, title, format, poster }) =>
        anilistId ? [animeMeta(anilistId, title, format, poster)] : [],
      )
    : [];
  const [screen, manga] = await Promise.all([
    Promise.all(made.liveAction.slice(0, MOST_ADAPTED).map(screenVersion)),
    Promise.all(
      (options.manga ? made.manga : [])
        .slice(0, MOST_ADAPTED)
        .map(({ anilistId }) => (anilistId ? safeListing(anilistId) : null)),
    ),
  ]);
  const watch = [...screen.flat(), ...anime.slice(0, MOST_ADAPTED)];
  const alike = watch[0]
    ? await similar(watch[0], await kitsuIdOf(watch[0].id), options.tmdbKey)
    : [];
  return {
    watch: [...watch, ...alike],
    reads: [
      ...manga.flatMap((listing) => (listing ? [mangaRead(listing)] : [])),
      ...books.slice(0, MOST_BOOKS).map(bookRead),
    ],
  };
}

const LOADED = new Map<string, Promise<NextUp>>();

/** What to watch or read after a finished thing. Asked for once while the app is open. */
export function nextUp(thing: FinishedThing, options: NextUpOptions): Promise<NextUp> {
  const { tmdbKey, anime, manga, books } = options;
  const at = [thing.kind, thing.id, !!tmdbKey, anime, manga, books].join("|");
  const known = LOADED.get(at);
  if (known) return known;
  const load = (
    thing.kind === "manga"
      ? afterManga(thing, options)
      : thing.kind === "book"
        ? afterBook(thing, options)
        : afterWatching(thing, options)
  ).catch(() => NOTHING);
  LOADED.set(at, load);
  // Nothing found is often a connection that failed, so it is worth asking again later.
  void load.then(({ watch, reads }) => {
    if (watch.length === 0 && reads.length === 0) LOADED.delete(at);
  });
  return load;
}

/** Every episode of the show was seen, and none is on its way. Unknown counts as not finished. */
export async function showFinished({ id, item }: FinishedThing, tmdbKey: string): Promise<boolean> {
  const anime = isCardAnimeId(id);
  const ids = [id, ...(item?.altIds ?? [])];
  const imdbId =
    ids.find((one) => one.startsWith("tt")) ??
    (id.startsWith("tmdb:") && tmdbKey ? await inTime(tmdbImdbId(tmdbKey, id), null) : null);
  const videos: Meta["videos"] = anime
    ? (await inTime(animeKitsuMeta(id), null))?.videos
    : imdbId
      ? (await inTime(cinemetaMeta("series", imdbId), null))?.videos
      : undefined;
  if (!videos?.length) return false;
  const now = Date.now();
  if (videos.some((video) => Date.parse(video.released ?? video.firstAired ?? "") > now))
    return false;
  const candidate = {
    id,
    imdbId,
    type: anime ? ("anime" as const) : ("series" as const),
    videos,
    stremio: item?.state?.watched ? item : undefined,
  };
  return (await inTime(isSeriesFinished(candidate), null)) === true;
}
