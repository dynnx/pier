import type { Meta } from "@/lib/cinemeta";
import { KNOWN_TITLES, type TasteTitle } from "@/lib/first-run/taste-titles";
import type { FilmLanguage } from "@/lib/first-run/films";

/*
 * What the window shows. Every picture is fetched while Pier runs, from the places the app uses
 * anyway; without internet its name stands in its place.
 */

const hub = (kind: string, size: string, id: string) =>
  id.startsWith("http") ? (kind === "background" ? id : "") : `https://images.metahub.space/${kind}/${size}/${id}/img`;
export const wide = (id: string) => hub("background", "small", id);
export const big = (id: string) => hub("background", "medium", id);
export const logo = (id: string) => hub("logo", "medium", id);
export const cover = (id: string) => hub("poster", "medium", id);
const banner = (f: string) => `https://s4.anilist.co/file/anilistcdn/media/manga/banner/${f}.jpg`;

/** The picture of something picked: by its IMDb id, else the one it came with. */
export const artId = (m: Meta): string => {
  const id = m.imdb_id ?? m.id;
  return id.startsWith("tt") ? id : (m.background ?? m.poster ?? "");
};

const by = new Map(KNOWN_TITLES.map((t) => [t.id, t]));
const pick = (ids: string) => ids.split(" ").flatMap((id) => by.get(id) ?? []);

export const HERO: Record<string, { name: string; year: string; kind: string }> = {
  tt9335498: { name: "Demon Slayer", year: "2019", kind: "Anime" },
  tt15239678: { name: "Dune: Part Two", year: "2024", kind: "Movies" },
  tt4574334: { name: "Stranger Things", year: "2016", kind: "TV" },
};

export const ANIME: TasteTitle[] = pick(
  "tt12343534 tt13706018 tt2560140 tt22248376 tt0388629 tt21209876 tt13616990 tt0877057 tt2098220 tt5311514 tt0245429 tt21030032",
);
export const MOVIES: TasteTitle[] = pick(
  "tt15239678 tt0816692 tt1375666 tt9362722 tt15398776 tt6751668 tt0468569 tt0133093 tt3783958",
);
export const SHOWS: TasteTitle[] = pick(
  "tt3581920 tt0903747 tt11280740 tt2788316 tt11126994 tt10919420 tt0944947 tt14452776 tt0386676 tt6741278 tt4574334",
);

export type Wide = { name: string; note?: string; art: string; logo?: string };
export const MANGA: Wide[] = [
  { name: "One Piece", art: banner("30013-hbbRZqC5MjYh") },
  { name: "Jujutsu Kaisen", art: banner("101517-FrJtb3Th3HtF") },
  { name: "Solo Leveling", art: banner("105398-4UrEhdqZukrg") },
  { name: "Vagabond", art: banner("30656-XYzvRlsc3iK4") },
  { name: "Chainsaw Man", art: banner("105778-ppHaMwown6c9") },
  { name: "Berserk", art: banner("30002-3TuoSMl20fUX") },
];
/** Books people know from the screen. */
export const BOOKS: Wide[] = [
  { name: "Dune", note: "Frank Herbert", art: wide("tt1160419") },
  { name: "Harry Potter", note: "J. K. Rowling", art: wide("tt0241527") },
  { name: "The Lord of the Rings", note: "J. R. R. Tolkien", art: wide("tt0120737") },
  { name: "Shōgun", note: "James Clavell", art: wide("tt2788316") },
  { name: "A Game of Thrones", note: "George R. R. Martin", art: wide("tt0944947") },
  { name: "The Three-Body Problem", note: "Liu Cixin", art: wide("tt20242042") },
];
const show = (id: string, name: string): Wide => ({ name, art: wide(id), logo: logo(id) });
/** Shows made from games. */
export const GAMES: Wide[] = [
  show("tt3581920", "The Last of Us"),
  show("tt11126994", "Arcane"),
  show("tt12590266", "Cyberpunk: Edgerunners"),
  show("tt12637874", "Fallout"),
  show("tt5180504", "The Witcher"),
  show("tt6517102", "Castlevania"),
];
export const MUSIC: Wide[] = [
  { name: "Interstellar", note: "Hans Zimmer", art: cover("tt0816692") },
  { name: "Your Name", note: "RADWIMPS", art: cover("tt5311514") },
  { name: "La La Land", note: "Justin Hurwitz", art: cover("tt3783958") },
  { name: "Dune: Part Two", note: "Hans Zimmer", art: cover("tt15239678") },
  { name: "Attack on Titan", note: "Hiroyuki Sawano", art: cover("tt2560140") },
  { name: "Spirited Away", note: "Joe Hisaishi", art: cover("tt0245429") },
  { name: "Inception", note: "Hans Zimmer", art: cover("tt1375666") },
  { name: "Game of Thrones", note: "Ramin Djawadi", art: cover("tt0944947") },
];

/** What plays while somebody picks a language: a show made in it. */
export const SPOKEN: Record<FilmLanguage, { id: string; name: string }> = {
  ja: { id: "tt5311514", name: "Your Name" },
  ko: { id: "tt10919420", name: "Squid Game" },
  es: { id: "tt6468322", name: "Money Heist" },
  fr: { id: "tt2531336", name: "Lupin" },
  de: { id: "tt5753856", name: "Dark" },
  zh: { id: "tt20242042", name: "Three-Body" },
  it: { id: "tt7278862", name: "My Brilliant Friend" },
  pt: { id: "tt4922804", name: "3%" },
  en: { id: "tt4574334", name: "Stranger Things" },
};
