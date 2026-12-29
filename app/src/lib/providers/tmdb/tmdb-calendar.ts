import { effectiveTmdbLanguage, get } from "./tmdb-client";
import { loadStoredSettings } from "../../settings/load";
import { tmdbBackdropUrl, tmdbPosterThumbUrl } from "./tmdb-image-rungs";
import {
  pickTmdbTitle,
  tmdbEnglishTitle,
  tmdbLanguageBase,
  type TmdbTranslations,
} from "./tmdb-title-fallback";

const poster = (p: string | null | undefined) => tmdbPosterThumbUrl(p) ?? null;
const still = (p: string | null | undefined) => tmdbBackdropUrl(p) ?? null;
const backdrop = (p: string | null | undefined) => tmdbBackdropUrl(p) ?? null;

const ANIMATION_GENRE_ID = 16;

function calendarTitle(
  localized: string | undefined,
  original: string | undefined,
  originalLanguage: string | undefined,
  translations: TmdbTranslations | undefined,
): string {
  return pickTmdbTitle({
    localized: localized ?? "",
    original: original ?? "",
    english: tmdbEnglishTitle(translations),
    originalLanguage,
    targetLanguage: effectiveTmdbLanguage(),
    translateTitles: loadStoredSettings().translateTitles,
  });
}

function wantsTranslations(): boolean {
  const base = tmdbLanguageBase(effectiveTmdbLanguage());
  return loadStoredSettings().translateTitles && !!base && base !== "en";
}

export type TmdbUpcomingEpisode = {
  season: number;
  number: number;
  name: string;
  airDate: string;
  image: string | null;
  overview: string;
  voteAverage: number;
};

export type TmdbTvUpcoming = {
  name: string;
  poster: string | null;
  isAnime: boolean;
  episodes: TmdbUpcomingEpisode[];
};

export type TmdbMovieRelease = {
  name: string;
  poster: string | null;
  background: string | null;
  releaseDate: string;
  isAnime: boolean;
  overview: string;
  voteAverage: number;
};

export async function tmdbFindByImdb(
  key: string,
  ttId: string,
): Promise<{ tvId: number | null; movieId: number | null }> {
  const data = await get<{
    tv_results?: Array<{ id: number }>;
    movie_results?: Array<{ id: number }>;
  }>(key, `find/${ttId}`, { external_source: "imdb_id" });
  return {
    tvId: data?.tv_results?.[0]?.id ?? null,
    movieId: data?.movie_results?.[0]?.id ?? null,
  };
}

type TvDetail = {
  name?: string;
  original_name?: string;
  original_language?: string;
  translations?: TmdbTranslations;
  poster_path?: string | null;
  genres?: Array<{ id: number }>;
  next_episode_to_air?: { season_number?: number } | null;
  last_episode_to_air?: { season_number?: number } | null;
  seasons?: Array<{ season_number?: number; air_date?: string | null; episode_count?: number }>;
};

type SeasonDetail = {
  episodes?: Array<{
    season_number?: number;
    episode_number?: number;
    name?: string;
    air_date?: string | null;
    still_path?: string | null;
    overview?: string;
    vote_average?: number;
  }>;
};

export async function tmdbTvPoster(key: string, tvId: number): Promise<string | null> {
  const tv = await get<TvDetail>(key, `tv/${tvId}`);
  return tv ? poster(tv.poster_path) : null;
}

const DAY_MS = 86_400_000;
/** Shorter than any window, so none is stepped over. */
const STEP_MS = 14 * DAY_MS;
/** How long a season may still go on once the next one has started. */
const OVERLAP_MS = 84 * DAY_MS;

/**
 * Seasons that started before the window and may go on in it: until the next one starts, or a
 * little longer when it has too many episodes to be over by then at one a week. The newest one has
 * no end; it only counts here when TMDB names no last or next episode.
 */
function seasonsRunning(tv: TvDetail, inWindow: (date: string) => boolean): number[] {
  const dated = (tv.seasons ?? [])
    .map(({ season_number, air_date, episode_count }) => ({
      n: season_number ?? 0,
      at: Date.parse(air_date ?? ""),
      weeks: episode_count ?? 0,
    }))
    .filter(({ n, at }) => n > 0 && Number.isFinite(at))
    .sort((a, b) => a.at - b.at);
  const newest = tv.last_episode_to_air || tv.next_episode_to_air ? [] : dated.slice(-1);
  const older = dated.slice(0, -1).flatMap(({ n, at, weeks }, i) => {
    const next = dated[i + 1].at;
    const end = Math.max(next, Math.min(at + weeks * 7 * DAY_MS, next + OVERLAP_MS)) - DAY_MS;
    for (let day = at; day < end; day += STEP_MS)
      if (inWindow(new Date(day).toISOString().slice(0, 10))) return [n];
    return end > at && inWindow(new Date(end).toISOString().slice(0, 10)) ? [n] : [];
  });
  return [...older, ...newest.map(({ n }) => n)];
}

export async function tmdbTvUpcoming(
  key: string,
  tvId: number,
  inWindow: (date: string) => boolean,
): Promise<TmdbTvUpcoming | null> {
  const tv = await get<TvDetail>(
    key,
    `tv/${tvId}`,
    wantsTranslations() ? { append_to_response: "translations" } : {},
  );
  if (!tv) return null;
  const isAnime = (tv.genres ?? []).some((g) => g.id === ANIMATION_GENRE_ID);
  const seasons = new Set<number>();
  if (typeof tv.next_episode_to_air?.season_number === "number") {
    seasons.add(tv.next_episode_to_air.season_number);
  }
  if (typeof tv.last_episode_to_air?.season_number === "number") {
    seasons.add(tv.last_episode_to_air.season_number);
  }
  for (const s of tv.seasons ?? []) {
    if (typeof s.season_number === "number" && s.air_date && inWindow(s.air_date.slice(0, 10))) {
      seasons.add(s.season_number);
    }
  }
  for (const season of seasonsRunning(tv, inWindow)) seasons.add(season);
  const episodes: TmdbUpcomingEpisode[] = [];
  for (const season of seasons) {
    const sd = await get<SeasonDetail>(key, `tv/${tvId}/season/${season}`);
    for (const ep of sd?.episodes ?? []) {
      const date = (ep.air_date ?? "").slice(0, 10);
      if (!date || !inWindow(date) || typeof ep.episode_number !== "number") continue;
      episodes.push({
        season: ep.season_number ?? season,
        number: ep.episode_number,
        name: ep.name ?? "",
        airDate: date,
        image: still(ep.still_path),
        overview: ep.overview ?? "",
        voteAverage: ep.vote_average ?? 0,
      });
    }
  }
  return {
    name: calendarTitle(tv.name, tv.original_name, tv.original_language, tv.translations),
    poster: poster(tv.poster_path),
    isAnime,
    episodes,
  };
}

export async function tmdbMovieRelease(
  key: string,
  movieId: number,
): Promise<TmdbMovieRelease | null> {
  const m = await get<{
    title?: string;
    original_title?: string;
    original_language?: string;
    translations?: TmdbTranslations;
    poster_path?: string | null;
    backdrop_path?: string | null;
    release_date?: string | null;
    genres?: Array<{ id: number }>;
    overview?: string;
    vote_average?: number;
  }>(key, `movie/${movieId}`, wantsTranslations() ? { append_to_response: "translations" } : {});
  if (!m) return null;
  return {
    name: calendarTitle(m.title, m.original_title, m.original_language, m.translations),
    poster: poster(m.poster_path),
    background: backdrop(m.backdrop_path),
    releaseDate: (m.release_date ?? "").slice(0, 10),
    isAnime: (m.genres ?? []).some((g) => g.id === ANIMATION_GENRE_ID),
    overview: m.overview ?? "",
    voteAverage: m.vote_average ?? 0,
  };
}
