import { topMovies, topSeries, type Meta } from "./cinemeta";
import { MOVIE_GENRES as FILM, TV_GENRES as TV, dailySeed } from "./feed/tags";
import { tmdbDiscover } from "./providers/tmdb";

/** When somebody opens Home, by the clock of their own computer. */
export type Moment = {
  time: "morning" | "afternoon" | "evening" | "late";
  weekend: boolean;
  /** Turns the pages, so the same evening tomorrow shows other titles. */
  day: number;
};

export type Mood = {
  id: string;
  title: string;
  type: "movie" | "series";
  /** Any of these, by their names at Cinemeta. */
  genres: string[];
  longest?: number;
  shortest?: number;
  /** Only films rated for children too. */
  family?: boolean;
};

const NIGHT_ENDS = 5;
const PAGES = 3;

export function homeMoment(now: Date): Moment {
  const hour = now.getHours();
  // After midnight it is still the evening of the day before.
  const day = new Date(now);
  if (hour < NIGHT_ENDS) day.setDate(day.getDate() - 1);
  const late = hour < NIGHT_ENDS || hour >= 22;
  const time = late ? "late" : hour < 11 ? "morning" : hour < 17 ? "afternoon" : "evening";
  const week = day.getDay();
  const weekend = week === 0 || week === 6 || (week === 5 && (time === "evening" || late));
  return { time, weekend, day: dailySeed(day) };
}

const MOODS = {
  easy: {
    id: "easy",
    title: "An easy start to the day",
    type: "movie",
    genres: ["Comedy", "Family"],
    longest: 110,
  },
  slow: {
    id: "slow",
    title: "A slow weekend morning",
    type: "movie",
    genres: ["Animation", "Family"],
    family: true,
  },
  breakfast: {
    id: "breakfast",
    title: "Short episodes for breakfast",
    type: "series",
    genres: ["Comedy"],
    longest: 30,
  },
  family: {
    id: "family",
    title: "For the whole family",
    type: "movie",
    genres: ["Family", "Animation"],
    family: true,
  },
  adventure: {
    id: "adventure",
    title: "An afternoon adventure",
    type: "movie",
    genres: ["Adventure"],
  },
  tonight: {
    id: "tonight",
    title: "Good films for tonight",
    type: "movie",
    genres: ["Drama", "Mystery"],
    shortest: 80,
    longest: 130,
  },
  series: {
    id: "series",
    title: "A series for the evening",
    type: "series",
    genres: ["Drama", "Mystery"],
  },
  movieNight: {
    id: "movie-night",
    title: "Movie night",
    type: "movie",
    genres: ["Adventure", "Drama"],
    shortest: 110,
  },
  shortFilms: {
    id: "short-films",
    title: "Shorter films for late",
    type: "movie",
    genres: ["Comedy", "Drama"],
    shortest: 60,
    longest: 95,
  },
  bed: {
    id: "bed",
    title: "Short episodes before bed",
    type: "series",
    genres: ["Comedy", "Animation"],
    longest: 30,
  },
  upLate: {
    id: "up-late",
    title: "Mysteries for a late night",
    type: "movie",
    genres: ["Mystery", "Thriller"],
    shortest: 80,
  },
} satisfies Record<string, Mood>;

/** The two rows of a moment, the main one first. */
export function moodsFor({ time, weekend }: Moment): [Mood, Mood] {
  if (time === "afternoon") return [MOODS.family, MOODS.adventure];
  if (time === "morning") return [weekend ? MOODS.slow : MOODS.easy, MOODS.breakfast];
  if (time === "evening") return [weekend ? MOODS.movieNight : MOODS.tonight, MOODS.series];
  return weekend ? [MOODS.upLate, MOODS.bed] : [MOODS.bed, MOODS.shortFilms];
}

function minutes(runtime: string | undefined): number | null {
  const [, hours] = /(\d+)\s*h/i.exec(runtime ?? "") ?? [];
  const [, rest] = /(\d+)\s*m/i.exec(runtime ?? "") ?? [];
  return hours || rest ? Number(hours ?? 0) * 60 + Number(rest ?? 0) : null;
}

/** Whether a title has the length the row promises. A length that is not known does not. */
export function shortEnough(
  { runtime }: Pick<Meta, "runtime">,
  { longest, shortest }: Pick<Mood, "longest" | "shortest">,
): boolean {
  if (!longest && !shortest) return true;
  const length = minutes(runtime);
  return length != null && length <= (longest ?? Infinity) && length >= (shortest ?? 0);
}

function fromTmdb(key: string, mood: Mood, page: number): Promise<Meta[]> {
  const film = mood.type === "movie";
  const ids: Record<string, number> = film ? FILM : { ...TV, Adventure: TV["Action & Adventure"] };
  return tmdbDiscover(key, film ? "movie" : "tv", {
    // "|" means any of them.
    with_genres: mood.genres.map((genre) => ids[genre]).join("|"),
    "vote_average.gte": "7",
    "vote_count.gte": film ? "800" : "300",
    sort_by: "popularity.desc",
    page: String(page),
    ...(mood.longest ? { "with_runtime.lte": String(mood.longest) } : {}),
    // TMDB keeps 0 for a length it does not know.
    ...(mood.longest || mood.shortest ? { "with_runtime.gte": String(mood.shortest ?? 5) } : {}),
    ...(mood.family ? { certification_country: "US", "certification.lte": "PG" } : {}),
  });
}

async function fromCinemeta(mood: Mood): Promise<Meta[]> {
  const top = mood.type === "movie" ? topMovies : topSeries;
  const lists = await Promise.all(mood.genres.map((genre) => top(genre).catch(() => [])));
  const both = lists.flat().filter((meta) => shortEnough(meta, mood));
  // Cinemeta has no age ratings: a film for the family has to be called one.
  return mood.family
    ? both.filter(({ genres }) => genres?.includes("Family") && !genres.includes("Horror"))
    : both;
}

/** The titles of a mood. Only a kind and a length are asked for, nothing about the person. */
export async function loadMood(mood: Mood, tmdbKey: string, day: number): Promise<Meta[]> {
  if (!tmdbKey) return fromCinemeta(mood);
  const ask = (page: number) => fromTmdb(tmdbKey, mood, page).catch(() => []);
  const page = 1 + (day % PAGES);
  const found = await ask(page);
  if (found.length > 0) return found;
  const first = page > 1 ? await ask(1) : [];
  return first.length > 0 ? first : fromCinemeta(mood);
}
