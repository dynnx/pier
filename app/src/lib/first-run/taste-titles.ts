import {
  narrowMediaType,
  topMovies,
  topSeries,
  type Meta,
} from "@/lib/cinemeta";
import { tmdbDiscover, tmdbTrending } from "@/lib/providers/tmdb";
import { searchCinemeta } from "@/lib/search";
import { posterUrl } from "./films";

/*
 * What setup offers under "Pick a few you love": titles many people know, mostly anime first, then
 * what is popular now. The names are here, so the step also works without internet; the pictures
 * are fetched at run time.
 */

export type TasteKind = "anime" | "series" | "movie";
export type TasteTitle = Meta & { kind: TasteKind };

/** IMDb id | a: anime series, af: anime film, s: series, m: movie | name */
const KNOWN = `
tt2560140|a|Attack on Titan
tt4574334|s|Stranger Things
tt12343534|a|Jujutsu Kaisen
tt0388629|a|One Piece
tt15239678|m|Dune: Part Two
tt9335498|a|Demon Slayer
tt5311514|af|Your Name
tt11126994|s|Arcane
tt0877057|a|Death Note
tt21209876|a|Solo Leveling
tt1375666|m|Inception
tt13706018|a|Spy x Family
tt2098220|a|Hunter x Hunter
tt0903747|s|Breaking Bad
tt0245429|af|Spirited Away
tt9362722|m|Across the Spider-Verse
tt1355642|a|Fullmetal Alchemist: Brotherhood
tt13616990|a|Chainsaw Man
tt3581920|s|The Last of Us
tt21030032|a|Oshi no Ko
tt0213338|a|Cowboy Bebop
tt0816692|m|Interstellar
tt5626028|a|My Hero Academia
tt1910272|a|Steins;Gate
tt11280740|s|Severance
tt0347149|af|Howl's Moving Castle
tt3398540|a|Haikyu!!
tt6751668|m|Parasite
tt0988824|a|Naruto Shippuden
tt5323662|af|A Silent Voice
tt2788316|s|Shogun
tt9054364|a|That Time I Got Reincarnated as a Slime
tt4508902|a|One Punch Man
tt0468569|m|The Dark Knight
tt0434665|a|Bleach
tt7222086|a|Made in Abyss
tt22248376|a|Frieren
tt0944947|s|Game of Thrones
tt0112159|a|Neon Genesis Evangelion
tt16428256|af|Suzume
tt15398776|m|Oppenheimer
tt5607616|a|Re:Zero
tt5897304|a|Mob Psycho 100
tt10919420|s|Squid Game
tt0119698|af|Princess Mononoke
tt8788458|a|The Promised Neverland
tt0133093|m|The Matrix
tt0214341|a|Dragon Ball Z
tt9529546|a|The Rising of the Shield Hero
tt6741278|s|Invincible
tt2359704|a|JoJo's Bizarre Adventure
tt0094625|af|Akira
tt6710474|m|Everything Everywhere All at Once
tt22817632|a|Heavenly Delusion
tt7441658|a|Black Clover
tt10233448|a|Vinland Saga
tt14452776|s|The Bear
tt10885406|a|Ascendance of a Bookworm
tt3783958|m|La La Land
tt0386676|s|The Office
tt1160419|m|Dune
tt9218128|m|Gladiator II
`;

/** Titles from lines like the ones above. */
export const titlesOf = (rows: string): TasteTitle[] =>
  rows
    .trim()
    .split("\n")
    .map((row) => {
      const [id, code, name] = row.split("|");
      return {
        id,
        imdb_id: id,
        name,
        type: code === "m" || code === "af" ? "movie" : "series",
        kind: code.startsWith("a") ? "anime" : code === "s" ? "series" : "movie",
        poster: posterUrl(id),
      };
    });

export const KNOWN_TITLES: TasteTitle[] = titlesOf(KNOWN);

export const plainTitle = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "");

function kindOf(m: Meta): TasteKind {
  const drawn = m.genres?.some((g) => /animation|anime/i.test(g));
  const japanese = m.originalLanguage === "ja" || /japan/i.test(m.country ?? "");
  return m.type === "anime" || (drawn && japanese) ? "anime" : narrowMediaType(m.type);
}

/** `more` after `titles`, two anime to one other, and nothing twice, also under a longer name. */
export function addTitles(titles: TasteTitle[], more: TasteTitle[]): TasteTitle[] {
  const ids = new Set(titles.map((m) => m.id));
  const names = titles.map((m) => plainTitle(m.name));
  const fresh = more.filter((m) => {
    const name = plainTitle(m.name);
    if (!m.poster || !name || ids.has(m.id)) return false;
    if (names.some((n) => n === name || (n.length > 4 && name.startsWith(n)))) return false;
    ids.add(m.id);
    names.push(name);
    return true;
  });
  const anime = fresh.filter((m) => m.kind === "anime");
  const rest = fresh.filter((m) => m.kind !== "anime");
  const out = [...titles];
  while (anime.length || rest.length) out.push(...anime.splice(0, 2), ...rest.splice(0, 1));
  return out;
}

/** What is popular now, from TMDB with a key and from Cinemeta without one. Empty when offline. */
export async function popularTitles(tmdbKey: string): Promise<TasteTitle[]> {
  const none = () => [] as Meta[];
  const anime = (list: Meta[]) => list.map((m) => ({ ...m, kind: "anime" as const }));
  const plain = (list: Meta[]) => list.map((m) => ({ ...m, kind: kindOf(m) }));
  if (tmdbKey) {
    const [drawn, movies, series] = await Promise.all([
      tmdbDiscover(tmdbKey, "tv", {
        with_genres: "16",
        with_original_language: "ja",
        sort_by: "popularity.desc",
        "vote_count.gte": "300",
      }).catch(none),
      tmdbTrending(tmdbKey, "movie", "week").catch(none),
      tmdbTrending(tmdbKey, "tv", "week").catch(none),
    ]);
    if (drawn.length + movies.length + series.length)
      return [...anime(drawn), ...plain(movies), ...plain(series)];
  }
  const lists = await Promise.all([
    topSeries("Animation").catch(none),
    topMovies("Animation").catch(none),
    topMovies().catch(none),
    topSeries().catch(none),
  ]);
  return plain(lists.flatMap((list) => list.slice(0, 40)));
}

/** Titles that are not on the wall, by name. */
export async function findTitles(query: string, signal: AbortSignal): Promise<TasteTitle[]> {
  const { movies, series } = await searchCinemeta(query, signal);
  return [...series, ...movies].map((m) => ({ ...m, kind: kindOf(m) }));
}
