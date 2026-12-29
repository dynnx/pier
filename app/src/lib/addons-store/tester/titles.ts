import type { TestKind } from "./model";

type Ids = { imdb: string; tmdb: number };
export type VideoTitle = Ids & {
  kind: "anime" | "films" | "series";
  title: string;
  year: number;
  film?: boolean;
  /** Only anime has these. */
  anime?: {
    kitsu: number;
    mal: number;
    anilist: number;
    anidb: number;
    romaji: string;
    native: string;
    date: [number, number, number];
    episodes: number;
  };
};
export type NamedTitle = {
  kind: TestKind;
  title: string;
  /** Another name it goes by. */
  other?: string;
  /** Where it stands in the add-on's own lists. */
  own?: { type: string; id: string };
};
export type TestTitle = VideoTitle | NamedTitle;

const film = (title: string, year: number, imdb: string, tmdb: number): VideoTitle => ({
  kind: "films",
  title,
  year,
  imdb,
  tmdb,
  film: true,
});
const show = (title: string, year: number, imdb: string, tmdb: number): VideoTitle => ({
  kind: "series",
  title,
  year,
  imdb,
  tmdb,
});
const anime = (
  title: string,
  romaji: string,
  native: string,
  date: [number, number, number],
  episodes: number,
  imdb: string,
  [tmdb, kitsu, mal, anilist, anidb]: [number, number, number, number, number],
  film = false,
): VideoTitle => ({
  kind: "anime",
  title,
  year: date[0],
  imdb,
  tmdb,
  film,
  anime: { kitsu, mal, anilist, anidb, romaji, native, date, episodes },
});

/** New and old, short and very long, and one film. The first six alone are as mixed. */
export const ANIME: VideoTitle[] = [
  anime(
    "Frieren: Beyond Journey's End",
    "Sousou no Frieren",
    "葬送のフリーレン",
    [2023, 9, 29],
    28,
    "tt22248376",
    [209867, 46474, 52991, 154587, 17617],
  ),
  anime("One Piece", "One Piece", "ONE PIECE", [1999, 10, 20], 0, "tt0388629", [
    37854, 12, 21, 21, 69,
  ]),
  anime(
    "Spirited Away",
    "Sen to Chihiro no Kamikakushi",
    "千と千尋の神隠し",
    [2001, 7, 20],
    1,
    "tt0245429",
    [129, 176, 199, 199, 112],
    true,
  ),
  anime("Cowboy Bebop", "Cowboy Bebop", "カウボーイビバップ", [1998, 10, 24], 26, "tt0213338", [
    30991, 1, 1, 1, 23,
  ]),
  anime("Demon Slayer", "Kimetsu no Yaiba", "鬼滅の刃", [2019, 4, 6], 26, "tt9335498", [
    85937, 41370, 38000, 101922, 14107,
  ]),
  anime(
    "Fullmetal Alchemist: Brotherhood",
    "Hagane no Renkinjutsushi: Fullmetal Alchemist",
    "鋼の錬金術師 FULLMETAL ALCHEMIST",
    [2009, 4, 5],
    64,
    "tt1355642",
    [31911, 3936, 5114, 5114, 6107],
  ),
  anime(
    "Solo Leveling",
    "Ore dake Level Up na Ken",
    "俺だけレベルアップな件",
    [2024, 1, 7],
    12,
    "tt21209876",
    [127532, 46231, 52299, 151807, 17495],
  ),
  anime("Naruto", "Naruto", "NARUTO", [2002, 10, 3], 220, "tt0409591", [46260, 11, 20, 20, 239]),
  anime("Jujutsu Kaisen", "Jujutsu Kaisen", "呪術廻戦", [2020, 10, 3], 24, "tt12343534", [
    95479, 42765, 40748, 113415, 15275,
  ]),
  anime(
    "My Hero Academia",
    "Boku no Hero Academia",
    "僕のヒーローアカデミア",
    [2016, 4, 3],
    13,
    "tt5626028",
    [65930, 11469, 31964, 21459, 11739],
  ),
];

export const FILMS: VideoTitle[] = [
  film("Dune: Part Two", 2024, "tt15239678", 693134),
  film("Toy Story", 1995, "tt0114709", 862),
  film("Inception", 2010, "tt1375666", 27205),
  film("Casablanca", 1943, "tt0034583", 289),
  film("Crouching Tiger, Hidden Dragon", 2000, "tt0190332", 146),
  film("Jurassic Park", 1993, "tt0107290", 329),
  film("The Lord of the Rings: The Fellowship of the Ring", 2001, "tt0120737", 120),
  film("The Wizard of Oz", 1939, "tt0032138", 630),
];

export const SERIES: VideoTitle[] = [
  show("Stranger Things", 2016, "tt4574334", 66732),
  show("Friends", 1994, "tt0108778", 1668),
  show("The Simpsons", 1989, "tt0096697", 456),
  show("Planet Earth", 2006, "tt0795176", 1044),
  show("The Mandalorian", 2019, "tt8111088", 82856),
  show("Sherlock", 2010, "tt1475582", 19885),
  show("The Office", 2005, "tt0386676", 2316),
  show("Avatar: The Last Airbender", 2005, "tt0417299", 246),
];

const named = (kind: TestKind, titles: (string | [string, string])[]): NamedTitle[] =>
  titles.map((one) =>
    typeof one === "string" ? { kind, title: one } : { kind, title: one[0], other: one[1] },
  );

export const MANGA = named("manga", [
  "One Piece",
  ["Frieren: Beyond Journey's End", "Sousou no Frieren"],
  "Naruto",
  ["Demon Slayer", "Kimetsu no Yaiba"],
  "Chainsaw Man",
  ["Solo Leveling", "Na Honjaman Level-Up"],
  "Fruits Basket",
  "Spy x Family",
  ["Yotsuba&!", "Yotsubato"],
  ["Fullmetal Alchemist", "Hagane no Renkinjutsushi"],
]);

export const COMICS = named("comics", [
  "Batman",
  "Spider-Man",
  "Superman",
  "X-Men",
  "Garfield",
  "Invincible",
]);

export const CLASSICS = named("books", [
  "Pride and Prejudice",
  "Frankenstein",
  "Treasure Island",
  "Dracula",
  "Alice's Adventures in Wonderland",
  "The Time Machine",
  "Little Women",
  "The Adventures of Sherlock Holmes",
]);

/** Books their writers gave away under an open license. */
export const OPEN_BOOKS = named("books", [
  "Free Culture",
  "Little Brother",
  "Open Access",
  "Pro Git",
  "Think Python",
  "Eloquent JavaScript",
  "The Wealth of Networks",
  "Oral Literature in Africa",
]);

export const WEB_NOVELS = named("books", [
  "Solo Leveling",
  "Omniscient Reader's Viewpoint",
  "Lord of the Mysteries",
  "Overlord",
  "Sword Art Online",
  "The Beginning After the End",
  "Release That Witch",
  "Ascendance of a Bookworm",
]);

/** A book add-on doesn't say which books it is about, so it is tried on some of each. */
export const BOOKS: NamedTitle[] = [
  ...CLASSICS.slice(0, 4),
  ...WEB_NOVELS.slice(0, 2),
  ...named("books", ["The Hobbit", "Harry Potter and the Philosopher's Stone"]),
];

/** Words to look for on a video site, where nobody can say which titles it should have. */
export const SITE_WORDS = named("sites", ["news", "music", "cooking", "football", "piano", "nature"]);

/** A mix for add-ons that bring subtitles: they are asked with the same ids as streams. */
export const SUBTITLED: VideoTitle[] = [
  ...FILMS.slice(0, 5),
  ...SERIES.slice(0, 3),
  ...ANIME.slice(0, 2),
];

export const isVideoTitle = (title: TestTitle): title is VideoTitle => "imdb" in title;

/** Every id an add-on may know it by, of the first episode or of the film. */
export function idsOf(title: VideoTitle): string[] {
  const part = title.film ? "" : ":1";
  const both = title.film ? "" : ":1:1";
  const { anime } = title;
  return [
    ...(anime
      ? [
          `kitsu:${anime.kitsu}${part}`,
          `mal:${anime.mal}${part}`,
          `anilist:${anime.anilist}${part}`,
          `anidb:${anime.anidb}${part}`,
        ]
      : []),
    `${title.imdb}${both}`,
    `tmdb:${title.tmdb}${both}`,
  ];
}

/** Each kind in turn, so a test that has to stop early has still seen all of them. */
export function inTurn<T>(groups: T[][]): T[] {
  const longest = Math.max(0, ...groups.map((group) => group.length));
  return Array.from({ length: longest }, (_, i) =>
    groups.flatMap((group) => (i < group.length ? [group[i]!] : [])),
  ).flat();
}
