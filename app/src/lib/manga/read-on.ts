import { isFranchiseExtra, type FranchiseEntry } from "@/lib/providers/anime-detail";
import type { MangaUpdatesInfo } from "./mangaupdates";

type Told = { chapter: number; middle: boolean };

/**
 * "Vol 7, Chap 60 (S1) / Vol 9, Chap 80 (S2)" by season, 0 for one without a number. MangaUpdates is
 * written by hand: one piece that says anything else makes the whole line worth nothing here.
 */
function bySeason(line: string | undefined): Map<number, Told> | null {
  const out = new Map<number, Told>();
  for (const piece of line?.split(" / ") ?? []) {
    const found =
      /^(?:Vol\.? (\d+),? )?Chap(?:\.|ter)? (\d+)( Page \d+)?(?: \((?:S|Season )(\d+)\))?$/i.exec(
        piece.trim(),
      );
    const season = Number(found?.[4] ?? 0);
    if (!found || out.has(season)) return null;
    const volume = Number(found[1] ?? 1);
    const chapter = Number(found[2]);
    // So few for so many volumes: they begin again at 1 in each.
    if (volume > 1 && chapter < volume * 2) return null;
    out.set(season, { chapter, middle: !!found[3] });
  }
  return out.size > 0 && !(out.has(0) && out.size > 1) ? out : null;
}

/** The chapter to read on from after a season's last episode, or null where that isn't known for sure. */
export function chapterAfterSeason(
  info: Pick<MangaUpdatesInfo, "animeStart" | "animeEnd" | "latestChapter" | "completed">,
  season: number,
  only: boolean,
): number | null {
  const ends = bySeason(info.animeEnd);
  if (!ends) return null;
  const end = ends.get(season) ?? (only && season === 1 ? ends.get(0) : undefined);
  if (!end) return null;
  for (const [other, { chapter }] of ends)
    if (other > 0 && other !== season && other < season !== chapter < end.chapter) return null;
  const starts = bySeason(info.animeStart);
  if ((starts?.get(season)?.chapter ?? 0) > end.chapter) return null;
  const after = end.middle ? end.chapter : end.chapter + 1;
  // The next season starts there too, or somebody is wrong.
  const start = starts?.get(season + 1)?.chapter;
  if (start !== undefined && start !== after && start !== end.chapter) return null;
  const next = start ?? after;
  // An anime that told the whole manga leaves nothing to read on.
  const last = info.latestChapter ?? (info.completed ? 0 : next);
  return next <= last ? next : null;
}

const ROMAN = ["II", "III", "IV", "V", "VI"];
const ARC = /\barc\b|\bhen$/i;
const PART = /\b(?:part|cour|half)\b|\b(?:zenpen|kouhen|zenhan|kouhan)\b/i;

/** The number in a name: 1 for none, null where it can't be told. */
function namedSeason(name: string): number | null {
  const said = /\bseason (\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th) season\b/i.exec(name);
  if (said) return Number(said[1] ?? said[2]);
  if (/\bfinal\b|\bseason\b/i.test(name)) return null;
  const last = / (?:(\d)|(II|III|IV|V|VI))$/.exec(name.trim());
  return last ? (last[1] ? Number(last[1]) : ROMAN.indexOf(last[2]) + 2) || null : 1;
}

/**
 * Which season an entry is, where its name says so without a doubt. `more` are names of seasons
 * that are known of but not in the list.
 */
export function seasonOf(
  entry: FranchiseEntry,
  franchise: FranchiseEntry[],
  more: string[] = [],
): number | null {
  const { id, name } = entry.meta;
  if (isFranchiseExtra(entry) || ARC.test(name) || PART.test(name)) return null;
  const season = namedSeason(name);
  if (season === null) return null;
  const seasons = franchise.filter((f) => !isFranchiseExtra(f));
  // Without a number it is the first one.
  if (season === 1 && seasons[0]?.meta.id !== id) return null;
  const others = franchise
    .filter((f) => f.meta.id !== id && f.meta.type !== "movie")
    .map((f) => f.meta.name)
    .concat(more);
  const shared = others.some((other) => {
    if (PART.test(other)) {
      // "Season 2 Part 2" is the rest of season 2; a part that names no season may be of any.
      const of = /\bseason\b/i.test(other) ? namedSeason(other) : season;
      return of === season;
    }
    return season > 1 && !ARC.test(other) && namedSeason(other) === season;
  });
  return shared ? null : season;
}
