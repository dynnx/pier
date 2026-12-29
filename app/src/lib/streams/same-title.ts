const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const ROMAN = ["", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
const ARTICLES = new Set(["the", "a", "an"]);
const STUDIOS = new Set(["marvel", "marvels", "dc", "dcs", "disney", "disneys"]);
const PART = new Set(["part", "chapter", "volume", "vol", "episode", "pt"]);
const SEASON = new Set(["season", "seasons", "cour"]);
/** What a release adds behind a title without meaning another one. */
const RELEASE = new Set([
  ...["extended", "remastered", "uncut", "unrated", "theatrical", "imax", "edition", "cut"],
  ...["directors", "special", "final", "ultimate", "anniversary", "restored", "hybrid", "open"],
  ...["matte", "repack", "proper", "dubbed", "subbed", "dub", "sub", "subs", "multi", "dual"],
  ...["audio", "dl", "bd", "bdrip", "dvd", "3d", "uhd", "hdr", "web", "uncensored", "batch"],
  ...["english", "eng", "german", "french", "truefrench", "vostfr", "vff", "italian", "ita"],
  ...["spanish", "castellano", "latino", "esp", "hindi", "russian", "rus", "japanese", "korean"],
]);
/** Added words that often mean the same title and sometimes another one. */
const UNSURE = new Set([
  ...["us", "uk", "au", "nz", "tv", "movie", "film", "complete", "series", "collection"],
  ...["trilogy", "saga", "anthology", "aka", "uk", "miniseries", "mini", "show"],
]);
/** Languages that write a title without spaces, so its parts can't be told by them. */
const NO_SPACES = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/u;

export type TitleMatch = "sure" | "likely" | null;

const isNumber = (word: string | undefined) => /^\d{1,2}$/.test(word ?? "");

function wordsOf(title: string): string[] {
  const plain = title
    .toLowerCase()
    .replace(/æ/g, "ae")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'"‘’“”`]/g, "");
  const all = plain.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  let words = all.map((word) => {
    const n = Math.max(NUMBERS.indexOf(word), word ? ROMAN.indexOf(word) : -1);
    return n < 0 ? word : String(n + 1);
  });
  words = words.filter((word, i) => !(PART.has(word) && /^\d+$/.test(words[i + 1] ?? "")));
  // "Show 2nd Season" is the same show: the number of the season is compared on its own.
  const season = words.findIndex(
    (word, i) =>
      i > 0 &&
      (SEASON.has(word) || (/^(\d+(st|nd|rd|th)|final)$/.test(word) && SEASON.has(words[i + 1]))),
  );
  if (season > 0) words = words.slice(0, season);
  const bare = words.filter((word) => word !== "and");
  return bare.length > 0 ? bare : words;
}

/** The season a title names itself, as in "Show 2nd Season" or "Show Season 2". */
export function seasonInTitle(title: string): number | null {
  const found = /\b(\d{1,2})(?:st|nd|rd|th)\s+season\b|\bseason\s+(\d{1,2})\b/i.exec(title);
  return found ? Number(found[1] ?? found[2]) : null;
}

function withoutStudio(words: string[]): string[] {
  return words.length > 2 && STUDIOS.has(words[0]) ? words.slice(1) : words;
}

const withoutArticles = (words: string[]): string[] => {
  const bare = words.filter((word) => !ARTICLES.has(word));
  return bare.length > 0 ? bare : words;
};

/** Whether these words are a known title, or several, and then only what a release adds. */
function madeOf(words: string[], known: Set<string>, extras: (word: string) => boolean): boolean {
  const seen = new Set<number>();
  const from = (i: number, named: boolean): boolean => {
    if (i === words.length) return named;
    if (seen.has(i)) return false;
    seen.add(i);
    if (named && extras(words[i]) && from(i + 1, true)) return true;
    for (let end = i + 1, joined = ""; end <= words.length; end += 1) {
      joined += words[end - 1];
      if (known.has(joined) && from(end, true)) return true;
    }
    return false;
  };
  return from(0, false);
}

/** Where these words begin in the longer name, also when it writes them joined; -1 when nowhere. */
function placeIn(long: string[], short: string[]): number {
  const wanted = short.join("");
  for (let i = 0; i < long.length; i += 1) {
    for (let end = i, joined = ""; end < long.length && joined.length < wanted.length; end += 1) {
      joined += long[end];
      if (joined === wanted && end - i + 1 < long.length) return i;
    }
  }
  return -1;
}

/** The part a name begins with, or a part of it that is a title of its own. */
function isPartOf(long: string[], short: string[]): boolean {
  if (NO_SPACES.test(short.join(""))) {
    return short.join("").length > 1 && long.join("").includes(short.join(""));
  }
  const place = placeIn(long, short);
  if (place === 0 || (place > 0 && short.length > 1)) return true;
  // "Star Wars Andor" ends in the whole name; in "Captain Marvel" and "His Dark Materials" the
  // short words "Ma" and "Dark" mean nothing.
  return place > 0 && short[0].length > 4 && long.at(-1) === short[0];
}

/** The parts of "CSI: Crime Scene" and "Star Wars: Episode IV - A New Hope". */
const partsOf = (title: string): string[][] =>
  title
    .split(/:\s|：|\s[-–—]\s/)
    .map((part) => withoutArticles(wordsOf(part)))
    .filter((part) => part.join("").length > 1);

/** A name ending in another number is the next film, or the one before. */
function isOtherPart(a: string[], b: string[]): boolean {
  const last = (words: string[]) =>
    words.length > 1 && isNumber(words.at(-1)) ? words.at(-1)! : "1";
  return last(a) !== last(b);
}

/**
 * Whether a name is this title. "sure" is the whole title, with nothing but what a release adds
 * to it. "likely" is a part of it, or it with something more: that may be another title, so such
 * a file is offered and never started by itself.
 */
export function matchTitle(titles: string[], name: string, sameYearFilm: boolean): TitleMatch {
  const wanted = titles.map((title) => withoutStudio(wordsOf(title))).filter((t) => t.length > 0);
  const words = withoutStudio(wordsOf(name));
  if (words.length === 0) return null;
  const release = (word: string) => RELEASE.has(word) || (sameYearFilm && word === "1");
  if (madeOf(words, new Set(wanted.map((title) => title.join(""))), release)) return "sure";
  const bare = withoutArticles(words);
  const bares = wanted.map(withoutArticles);
  // "Lord of the Rings" is the whole title too; "Batman" and "The Batman" are two films.
  const clear = bares.filter((title) => sameYearFilm || title.length > 2);
  if (madeOf(bare, new Set(clear.map((title) => title.join(""))), release)) return "sure";
  const known = new Set(bares.map((title) => title.join("")));
  const loose = (word: string) => release(word) || UNSURE.has(word) || word === "1";
  if (madeOf(bare, known, loose)) return "likely";
  const likely = bares.some((title) => {
    if (!isPartOf(bare, title) && !isPartOf(title, bare)) return false;
    return sameYearFilm || !isOtherPart(bare, title);
  });
  if (likely) return "likely";
  const nameParts = partsOf(name);
  const isIn = (parts: string[][], whole: string[]) =>
    parts.length > 1 && parts.some((part) => part.join("") === whole.join(""));
  return titles.some((title) => isIn(partsOf(title), bare)) || bares.some((t) => isIn(nameParts, t))
    ? "likely"
    : null;
}

const TAG = /^[\s_.-]*(?:\[([^\]]*)\]|【([^】]*)】|\(([^)]*)\)|\{([^}]*)\})[\s_.-]*(?=[^\s_.-])/;
const TECHNICAL =
  /^(?:\d{3,4}[pi]|4k|uhd|bd|bdrip|web|web-?dl|dvd|hevc|avc|x26[45]|10.?bits?|[\da-f]{8})\b/i;

/**
 * A file name without the group, site or number in front, as in "[Group] Show - 04 [1080p]". Null when there is
 * none, or when nothing but a number would be left, as in "[REC] 2".
 */
export function withoutGroup(name: string): string | null {
  let rest = name.replace(/^\s*(?:www\.[^\s/]+|\d{1,2})\s+-+\s+(?=\S)/i, "");
  for (let first = true; ; first = false) {
    const found = TAG.exec(rest);
    if (!found) break;
    const tag = found[1] ?? found[2] ?? found[3] ?? found[4];
    const behind = rest.slice(found[0].length);
    // "[Group][Show][04]": the second one is the title.
    if (!first && !TECHNICAL.test(tag)) {
      rest = `${tag} ${behind.replace(/^\[(\d{1,4})\]/, "- $1 ")}`;
      break;
    }
    rest = behind;
  }
  if (rest === name || /^[\d\s_.()[\]-]*(?:\.\w{2,4})?$/.test(rest)) return null;
  return rest;
}
