import { metaLooksAnime } from "@/lib/anime-detect";
import { topMovies, topSeries, type Meta } from "@/lib/cinemeta";
import { GENRE_MOVIE_TO_TV, MOVIE_GENRES, shuffle } from "@/lib/feed/tags";
import { kidsCap } from "@/lib/kids-age";
import { keepForKids, LOWEST_FILM, noteForKids } from "@/lib/kids-rating";
import { tmdbDiscover } from "@/lib/providers/tmdb";
import { readLocalEntries } from "@/lib/watchlist";
import { buildDeck, interleave, type SwipeCard } from "./deck";

/** "watchlist", "popular", or a genre from `SWIPE_GENRES`. */
export type SwipeSource = string;

export const SWIPE_GENRES = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "Horror",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Thriller",
] as const;

/** Titles of a long watchlist whose age rating is looked up for one deck. */
const CHECKED = 120;

export type SwipeAllowed = { movies: boolean; shows: boolean; anime: boolean };

/** Films rated for a child, so that what is left after `keepForKids` still fills a deck. */
const kidFilms = (age: number) => ({
  certification_country: "US",
  "certification.gte": LOWEST_FILM,
  "certification.lte": kidsCap(age).movie,
  without_genres: "27,53",
});
/** TMDB can't list shows by rating, but it has the genres Kids and Family. */
const KID_SHOWS = "10762|10751";

/**
 * Loads a shuffled deck from lists Pier already uses. An empty deck means nothing was found. With an
 * `age`, only titles a child of that age may see are in it.
 */
export async function loadSwipeDeck(
  source: SwipeSource,
  allowed: SwipeAllowed,
  tmdbKey: string,
  age: number | null = null,
): Promise<SwipeCard[]> {
  const suits = (metas: Meta[]) => (age === null ? metas : keepForKids(tmdbKey, metas, age));
  const card = (meta: Meta) => ({
    id: meta.id,
    type: meta.type,
    name: meta.name,
    poster: meta.poster,
    year: meta.releaseInfo?.match(/\d{4}/)?.[0],
    anime: metaLooksAnime(meta),
  });
  if (source === "watchlist")
    return buildDeck(
      (
        await suits(
          shuffle(
            readLocalEntries()
              .filter((entry) => (entry.type === "movie" ? allowed.movies : allowed.shows))
              .filter((entry) => allowed.anime || !metaLooksAnime(entry as Meta))
              .map((entry) => entry as Meta),
          ).slice(0, age === null ? undefined : CHECKED),
        )
      ).map(card),
    );

  const load = async (type: "movie" | "series"): Promise<Meta[]> => {
    if (!(type === "movie" ? allowed.movies : allowed.shows)) return [];
    const genre = source === "popular" ? undefined : source;
    const movieId = genre ? MOVIE_GENRES[genre] : undefined;
    const id = type === "movie" || movieId == null ? movieId : GENRE_MOVIE_TO_TV[movieId];
    // Some genres, such as horror, have no counterpart for shows.
    if (genre && id == null) return [];
    const page = (n: number) =>
      tmdbDiscover(tmdbKey, type === "movie" ? "movie" : "tv", {
        ...(id == null ? {} : { with_genres: String(id) }),
        ...(age !== null && type === "movie" ? kidFilms(age) : {}),
        ...(age !== null && type === "series" && id == null ? { with_genres: KID_SHOWS } : {}),
        sort_by: "popularity.desc",
        include_adult: "false",
        "vote_count.gte": "100",
        page: String(n),
      }).catch(() => [] as Meta[]);
    const found = (await Promise.all([page(1), page(2)])).flat();
    if (found.length > 0) return age !== null && type === "movie" ? noteForKids(found, age) : found;
    return (type === "movie" ? topMovies : topSeries)(genre).catch(() => [] as Meta[]);
  };
  const usable = async (list: Meta[]) =>
    shuffle(await suits(list.filter((meta) => allowed.anime || !metaLooksAnime(meta)))).map(card);
  const [movies, shows] = await Promise.all([
    load("movie").then(usable),
    load("series").then(usable),
  ]);
  return buildDeck(interleave(movies, shows));
}
