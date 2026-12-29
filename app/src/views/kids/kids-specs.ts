import { type Meta } from "@/lib/cinemeta";
import { keepForKids, LOWEST_FILM, noteForKids } from "@/lib/kids-rating";
import { recentlyPlayed } from "@/lib/playback-history";
import { tmdbDiscoverPage } from "@/lib/providers/tmdb";
import { rotateDaily, type RowSpec } from "../movies/movie-specs";

/**
 * A failed page is an error, so that nobody takes it for the end of the row. Films are asked for by
 * rating. TMDB can't do that for shows, so those are looked up.
 */
async function discover(
  key: string,
  type: "movie" | "tv",
  asked: Record<string, string>,
  age: number,
): Promise<Meta[]> {
  const page = await tmdbDiscoverPage(key, type, asked);
  if (!page) throw new Error("no answer from TMDB");
  return type === "movie" ? noteForKids(page, age) : keepForKids(key, page, age);
}

const KID_MOVIE_BASE: Record<string, string> = {
  certification_country: "US",
  "certification.gte": LOWEST_FILM,
  without_genres: "27,53",
  include_adult: "false",
};

const KID_TV: Record<string, string> = {
  without_genres: "27,53",
  include_adult: "false",
};

export type KidsCap = {
  age: number;
  /** Highest US movie certificate. */
  movie: "G" | "PG";
  /** Only shows filed under TMDB's Kids genre. */
  kidsGenreTv: boolean;
};

const DEFAULT_CAP: KidsCap = { age: 7, movie: "PG", kidsGenreTv: false };

export async function buildKidsHero(
  key: string,
  seen: ReturnType<typeof recentlyPlayed>,
  cap: KidsCap = DEFAULT_CAP,
): Promise<Meta[]> {
  const KID_MOVIE = { ...KID_MOVIE_BASE, "certification.lte": cap.movie };
  const lists = await Promise.allSettled([
    discover(
      key,
      "movie",
      {
        with_genres: "10751",
        "vote_average.gte": "7.0",
        "vote_count.gte": "800",
        sort_by: "vote_average.desc",
        page: "1",
        ...KID_MOVIE,
      },
      cap.age,
    ),
    discover(
      key,
      "movie",
      {
        with_genres: "16",
        "vote_count.gte": "500",
        sort_by: "popularity.desc",
        page: "1",
        ...KID_MOVIE,
      },
      cap.age,
    ),
    discover(
      key,
      "movie",
      {
        with_genres: "10751",
        "vote_count.gte": "400",
        sort_by: "popularity.desc",
        page: "1",
        ...KID_MOVIE,
      },
      cap.age,
    ),
  ]);
  const pool: Meta[] = [];
  const ids = new Set<string>();
  for (const list of lists) {
    if (list.status === "rejected") continue;
    for (const m of list.value) {
      if (!m.background || ids.has(m.id)) continue;
      ids.add(m.id);
      pool.push(m);
    }
  }
  if (pool.length === 0 && lists.some((list) => list.status === "rejected"))
    throw new Error("no answer from TMDB");
  return rotateDaily(pool, 10, seen);
}

export function kidsSpecs(key: string, cap: KidsCap = DEFAULT_CAP): RowSpec[] {
  const KID_MOVIE = { ...KID_MOVIE_BASE, "certification.lte": cap.movie };
  return [
    {
      key: "trending-kids",
      title: "Trending for Kids",
      fetcher: (p) =>
        discover(
          key,
          "movie",
          {
            with_genres: "10751,16",
            "vote_count.gte": "200",
            sort_by: "popularity.desc",
            page: String(p),
            ...KID_MOVIE,
          },
          cap.age,
        ),
    },
    {
      key: "animated-movies",
      title: "Animated Movies",
      fetcher: (p) =>
        discover(
          key,
          "movie",
          {
            with_genres: "16",
            "vote_count.gte": "150",
            sort_by: "popularity.desc",
            page: String(p),
            ...KID_MOVIE,
          },
          cap.age,
        ),
    },
    {
      key: "g-pg-picks",
      title: "G and PG Picks",
      fetcher: (p) =>
        discover(
          key,
          "movie",
          {
            "vote_count.gte": "100",
            sort_by: "popularity.desc",
            page: String(p),
            ...KID_MOVIE,
            with_genres: "10751",
            without_genres: "16,27,53",
          },
          cap.age,
        ),
    },
    {
      key: "kids-tv",
      title: "Kids TV",
      fetcher: (p) =>
        discover(
          key,
          "tv",
          {
            with_genres: "10762",
            sort_by: "popularity.desc",
            page: String(p),
            ...KID_TV,
          },
          cap.age,
        ),
    },
    {
      key: "family-tv",
      title: "Family TV Nights",
      fetcher: (p) =>
        discover(
          key,
          "tv",
          {
            with_genres: cap.kidsGenreTv ? "10751,10762" : "10751",
            sort_by: "popularity.desc",
            page: String(p),
            ...KID_TV,
          },
          cap.age,
        ),
    },
    {
      key: "adventures-kids",
      title: "Adventures",
      fetcher: (p) =>
        discover(
          key,
          "movie",
          {
            with_genres: "12,10751",
            "vote_count.gte": "120",
            sort_by: "popularity.desc",
            page: String(p),
            ...KID_MOVIE,
          },
          cap.age,
        ),
    },
    {
      key: "sing-along-kids",
      title: "Sing-Along and Musicals",
      fetcher: (p) =>
        discover(
          key,
          "movie",
          {
            with_genres: "10402,10751",
            "vote_count.gte": "50",
            sort_by: "popularity.desc",
            page: String(p),
            ...KID_MOVIE,
          },
          cap.age,
        ),
    },
  ];
}
