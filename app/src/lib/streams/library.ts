import { parse } from "parse-torrent-title";
import type { DebridResult, DebridSlug, DebridStore, LibraryEntry } from "@/lib/debrid/types";
import { episodeFileMatch } from "./episode-file";
import { matchTitle, seasonInTitle, withoutGroup, type TitleMatch } from "./same-title";
import type { Stream } from "./types";

export type LibraryQuery = {
  type: "movie" | "series";
  imdbId: string;
  title: string;
  /** The names it has elsewhere, such as its original one. */
  otherTitles?: string[] | null;
  year?: number;
  season?: number;
  episode?: number;
};

/** One `listLibrary` sweep per provider, shared between the library-stream matcher
 *  and the cache cross-check so the provider is only asked once. */
export type LibraryListings = Promise<Array<PromiseSettledResult<DebridResult<LibraryEntry[]>>>>;

export async function fetchLibraryStreams(
  clients: DebridStore[],
  query: LibraryQuery,
  signal: AbortSignal,
  sharedListings?: LibraryListings,
): Promise<Stream[]> {
  if (clients.length === 0) return [];
  const settled = sharedListings
    ? await sharedListings
    : await Promise.allSettled(clients.map((c) => c.listLibrary(signal)));
  const found: Array<{ slug: DebridSlug; entry: LibraryEntry; matched: MatchInfo }> = [];
  const seen: Seen = { otherYear: false };
  for (let i = 0; i < clients.length; i++) {
    const r = settled[i];
    if (r.status !== "fulfilled" || !r.value.ok) continue;
    const slug = clients[i].slug;
    for (const entry of r.value.data) {
      if (!entry.hash) continue;
      const matched = matchEntry(entry, query, seen);
      if (matched) found.push({ slug, entry, matched });
    }
  }
  return found.map(({ slug, entry, matched }) =>
    // Two titles of one name lie here, and this file doesn't say which one it is.
    buildLibraryStream(slug, entry, matched.sure && !(seen.otherYear && !matched.dated), matched),
  );
}

/** Whether the library has the same title from another year too. */
type Seen = { otherYear: boolean };

function matchEntry(entry: LibraryEntry, query: LibraryQuery, seen: Seen): MatchInfo | null {
  const videos = (entry.files ?? [])
    .map((file, idx) => ({ name: file.name, idx }))
    .filter((file) => VIDEO_EXT_RE.test(file.name));
  let likely: MatchInfo | null = null;
  for (const { name, idx } of videos) {
    const m = checkText(name, entry, query, idx, seen);
    if (m?.sure) return m;
    likely ??= m;
  }
  // The folder's name says nothing when all of its files name another episode.
  const { season, episode } = query;
  const holdsIt =
    videos.length === 0 ||
    videos.some((f) => episodeFileMatch(f.name, season, episode) !== "mismatch");
  const folder = holdsIt ? checkText(entry.name, entry, query, undefined, seen) : null;
  if (folder?.sure) return folder;
  return likely ?? folder ?? positionalMatch(entry, query, seen);
}

const VIDEO_EXT_RE = /\.(mkv|mp4|avi|mov|m4v|webm|ts|flv|wmv|m2ts|mpg|mpeg|ogv|3gp)(\?|#|$)/i;
const NON_EPISODE_RE =
  /(?:^|[^a-z0-9])(?:ncop|nced|creditless|opening|ending|preview|trailer|extra|special|sample|menu|bonus|interview|making|scan|booklet|ost)(?:[^a-z0-9]|$)/i;
const NOT_THE_FILM_RE = /(?:^|[^a-z0-9])(?:sample|trailer|preview)(?:[^a-z0-9]|$)/i;

const titlesOf = (query: LibraryQuery): string[] => [query.title, ...(query.otherTitles ?? [])];

const imdbIn = (text: string): string | null => /\btt\d{7,}/i.exec(text)?.[0].toLowerCase() ?? null;

/** What the id in a name says: this title, another one, or nothing. */
function idSays(entry: LibraryEntry, text: string, query: LibraryQuery): boolean | null {
  const wanted = imdbIn(query.imdbId ?? "");
  const found = imdbIn(text) ?? imdbIn(entry.name);
  if (!wanted || !found) return null;
  return wanted === found;
}

/** Years a name gives, without the ones that are part of the title, as in "Blade Runner 2049". */
function yearsIn(text: string, query: LibraryQuery): number[] {
  const own = new Set(query.title.match(/\d{4}/g) ?? []);
  const all = text.match(/(?<![\dA-Za-z])(?:19|20)\d\d(?![\dA-Za-z])/g) ?? [];
  const others = all.filter((year) => !own.has(year));
  return (others.length > 0 ? others : all.length > 1 ? all : []).map(Number);
}

type Reading = {
  title: string;
  season?: number;
  episode?: number;
  resolution?: string;
  codec?: string;
  /** The brackets in front were taken as the title's own. */
  whole: boolean;
};

const SEASON_RE = /[\s.([-]+(?:s\d{1,3}(?:[\s.-]*e\d|\b)|seasons?\s?\d|\d{1,2}x\d{2})/i;
const QUALITY_RE =
  /[\s.([-]+(?:\d{3,4}[pi]|4k|blu-?ray|web(?:-?dl|rip)?|hdtv|dvd(?:rip)?|bd(?:rip)?)\b/i;

/** The ways to read a name: as it stands, and without the group in front of it. */
function readingsOf(path: string, query: LibraryQuery): Reading[] {
  const text = path.split(/[\\/]/).pop() || path;
  const bare = withoutGroup(text);
  const names = bare == null ? [text] : [bare, text];
  return names.flatMap((name) => {
    const spaced = name.replace(/_/g, " ");
    const ptt = parse(spaced);
    const base = { ...ptt, whole: bare != null && name === text };
    const clean = (title: string) => title.replace(/[[({][^\])}]*$/, "").trim() || title;
    const title = clean(ptt.title ?? spaced);
    const out: Reading[] = [{ ...base, title }];
    // A number in the title can look like its year, and the title then ends too early.
    const film = query.type === "movie";
    const ends = [film ? QUALITY_RE : SEASON_RE];
    if (film && query.year != null) ends.push(new RegExp(`[\\s.(\\[]+${query.year}\\b`));
    for (const end of ends) {
      const cut = spaced.search(end);
      if (cut > 0) out.push({ ...base, title: clean(spaced.slice(0, cut).replace(/\./g, " ")) });
    }
    if (!film && ptt.episode == null) {
      // "Show 04" and "Show - 04" name the episode, which the parser does not always see.
      const number = numberBehind(spaced, title);
      if (number) out.unshift({ ...base, title: number.title, episode: number.episode });
    }
    return out;
  });
}

function numberBehind(name: string, title: string): { title: string; episode: number } | null {
  const inTitle = /^(.*\S)[\s-]+0*(\d{1,3})$/.exec(title);
  if (inTitle) return { title: inTitle[1], episode: Number(inTitle[2]) };
  const at = name.indexOf(title);
  if (at < 0) return null;
  const behind = name.slice(at + title.length);
  const found =
    /^[^\p{L}\d]*(?:\((?:19|20)\d\d\)[^\p{L}\d]*)?(?:s\d{1,2}[\s-]+|\d(?:st|nd|rd|th) season[\s-]+)?(?:ep?\.?\s*|episode\s*)?0*(\d{1,4})(?:v\d)?(?![\p{L}\d.])/iu.exec(
      behind,
    ) ?? /^[^\p{L}\d]*0*(\d{1,4})(?:v\d)?\.\w{2,4}$/iu.exec(behind);
  const episode = found ? Number(found[1]) : 0;
  return episode > 0 && !/^(?:19|20)\d\d$/.test(found![1]) ? { title, episode } : null;
}

function titleOf(
  readings: Reading[],
  query: LibraryQuery,
  sameYearFilm: boolean,
): { match: TitleMatch; reading: Reading } {
  let best: { match: TitleMatch; reading: Reading } = { match: null, reading: readings[0] };
  for (const reading of readings) {
    const match = matchTitle(titlesOf(query), reading.title, sameYearFilm);
    if (match === "sure") return { match, reading };
    // A group's own name is no title, however much it looks like one.
    if (match === "likely" && !best.match && !reading.whole) best = { match, reading };
  }
  return best;
}

function positionalMatch(entry: LibraryEntry, query: LibraryQuery, seen: Seen): MatchInfo | null {
  if (query.type !== "series" || query.episode == null) return null;
  if (!entry.files || entry.files.length < 2) return null;
  const texts = [entry.name, ...entry.files.map((f) => f.name)];
  const checks = texts.map((text) => checkTitle(text, entry, query, seen));
  const best = checks.find((check) => check?.match === "sure") ?? checks.find((check) => check);
  if (!best) return null;
  // Position stands in for the episode number only when nothing names a different season.
  const seasons = new Set(texts.map((t) => parse(t).season).filter((season) => season != null));
  if (query.season != null && [...seasons].some((season) => season !== query.season)) return null;
  const vids = entry.files
    .map((f, idx) => ({ name: f.name, idx }))
    .filter((f) => VIDEO_EXT_RE.test(f.name) && !NON_EPISODE_RE.test(f.name));
  if (vids.length < 2) return null;
  vids.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
  );
  const { season, episode } = query;
  const first = season == null || season === 1 || seasons.has(season);
  const numberOf = (name: string): number | undefined =>
    /^\D{0,3}0*(\d{1,3})(?:v\d)?(?!\d|[pi]\b)/i.exec(name)?.[1] != null
      ? Number(/\d+/.exec(name)![0])
      : readingsOf(name, query).find((reading) => reading.episode != null)?.episode;
  // In its first season a file's own number is worth more than its place in the list.
  const numbered = vids.filter((file) => numberOf(file.name) === episode);
  const chosen = first && numbered.length > 0 ? numbered[0] : vids[episode - 1];
  if (!chosen) return null;
  const number = numberOf(chosen.name);
  if (season === 1 && number != null && number !== episode) return null;
  const p = parse(chosen.name);
  return {
    fileIdx: chosen.idx,
    parsedTitle: p.title ?? chosen.name,
    resolution: p.resolution,
    codec: p.codec,
    sure: best.match === "sure" && first && number === episode && numbered.length === 1,
    dated: best.dated,
  };
}

/** The title, the year and the id: whether a name can be this film or show at all. */
function checkTitle(
  text: string,
  entry: LibraryEntry,
  query: LibraryQuery,
  seen: Seen,
): { match: "sure" | "likely"; dated: boolean; reading: Reading } | null {
  const byId = idSays(entry, text, query);
  const readings = readingsOf(text, query);
  if (byId === false) return null;
  if (byId) return { match: "sure", dated: true, reading: readings[0] };
  const here = yearsIn(text, query);
  const years = here.length > 0 ? here : yearsIn(entry.name, query);
  const film = query.type === "movie";
  const sameYear = query.year != null && years.includes(query.year);
  const { match, reading } = titleOf(readings, query, film && sameYear);
  if (!match) return null;
  const dated = years.length > 0;
  if (dated && !sameYear && query.year != null) {
    // A film's year can be one off; a show's file can carry the year of its season.
    const near = years.some((year) =>
      film ? Math.abs(year - query.year!) <= 1 : year >= query.year! - 1,
    );
    if (match === "sure") seen.otherYear = true;
    if (!near) return null;
  }
  // A film's name without a year fits its remakes just as well.
  const sure = match === "sure" && (dated ? sameYear : !film);
  return { match: sure ? "sure" : "likely", dated, reading };
}

function checkText(
  text: string,
  entry: LibraryEntry,
  query: LibraryQuery,
  fileIdx: number | undefined,
  seen: Seen,
): MatchInfo | null {
  const checked = checkTitle(text, entry, query, seen);
  if (!checked) return null;
  const { reading } = checked;
  const { season, episode } = reading;
  let sure = checked.match === "sure" && !NOT_THE_FILM_RE.test(text);
  if (query.type === "movie") {
    // Only a show has seasons. "Episode 4" alone can be part of a film's title.
    if (season != null) return null;
    if (episode != null) sure = false;
  } else {
    const own = seasonInTitle(query.title);
    const named = season ?? seasonInTitle(reading.title) ?? undefined;
    const asked = query.season ?? own ?? undefined;
    if (asked != null && named != null && named !== asked) return null;
    if (query.season != null && named == null && !(query.season === 1 && episode != null)) {
      return null;
    }
    if (query.episode != null && episode != null && episode !== query.episode) return null;
    if (named == null && episode == null && (query.season != null || query.episode != null)) {
      return null;
    }
    if (query.season == null && (named ?? 1) > 1 && own == null) sure = false;
    if (own != null && own > 1 && named == null) sure = false;
    if (query.episode == null) sure = false;
  }
  return {
    fileIdx,
    parsedTitle: reading.title,
    resolution: reading.resolution,
    codec: reading.codec,
    sure,
    dated: checked.dated,
  };
}

function buildLibraryStream(
  slug: DebridSlug,
  entry: LibraryEntry,
  sure: boolean,
  m: MatchInfo,
): Stream {
  const filename = (m.fileIdx == null ? null : entry.files?.[m.fileIdx]?.name) ?? entry.name;
  const cacheTag = `[${slug.toUpperCase()}+]`;
  return {
    name: filename,
    title: `${cacheTag} ${displayName(slug)} Library`,
    infoHash: entry.hash,
    fileIdx: m.fileIdx,
    addonId: `${slug}-library`,
    addonName: `${displayName(slug)} Library`,
    ...(sure ? {} : { unsure: true as const }),
  };
}

function displayName(slug: DebridSlug): string {
  if (slug === "rd") return "Real-Debrid";
  if (slug === "tb") return "TorBox";
  if (slug === "ad") return "AllDebrid";
  if (slug === "pm") return "Premiumize";
  return "Debrid-Link";
}

type MatchInfo = {
  fileIdx: number | undefined;
  parsedTitle: string;
  resolution?: string;
  codec?: string;
  sure: boolean;
  /** Its name or its folder's gives a year. */
  dated: boolean;
};
