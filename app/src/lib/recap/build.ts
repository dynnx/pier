import { distinctAbsolute } from "@/lib/episode-absolute";
import { isPlaceholderEpisodeText } from "@/lib/episode-text-placeholder";
import { isGenericEpisodeName } from "@/lib/providers/anime-episode-build";
import type { PlayEpisode } from "@/lib/view";

/** Away for this long, a show's page offers to tell what happened. */
export const PAGE_BREAK_DAYS = 21;
/** Away for this long, the player asks when the show goes on. */
export const PLAYER_BREAK_DAYS = 30;

const DAY_MS = 86_400_000;
/** More unseen episodes than this between two seen ones are not just a few skipped. */
const LARGE_GAP = 6;
const LAST_EPISODES = 4;
const EARLIER_SEASONS = 2;
const LINES_LAST = 4;
const LINES_BEFORE = 2;
const STORY_CHARS = 24_000;

/** One list of episodes: a show, or one entry of an anime. */
export type RecapEntry = { id: string; episodes: PlayEpisode[] };

export type RecapRow = {
  id: string;
  /** Place of the entry in the story. */
  order: number;
  season: number;
  episode: number;
  /** As the show's page and its Resume button number it. */
  labelSeason: number;
  labelEpisode: number;
  absolute: number | null;
  watched: boolean;
  source: PlayEpisode;
};

export type RecapPart = {
  season: number;
  episode: number;
  absolute: number | null;
  title: string | null;
  still: string | null;
  lines: string[];
};

export type Recap = {
  /** The last episode the person has seen. */
  upTo: { season: number; episode: number; absolute: number | null };
  parts: RecapPart[];
  /** Every episode seen that has a text, whole, in the order of the story. */
  whole: RecapPart[];
};

export function longBreak(last: number, days: number, now = Date.now()): boolean {
  return last > 0 && now - last >= days * DAY_MS;
}

/** "3 weeks ago", "4 months ago", "last year", in the interface language. */
export function agoLong(ms: number, lang: string, now = Date.now()): string {
  const days = Math.max(0, Math.round((now - ms) / DAY_MS));
  const [n, unit]: [number, Intl.RelativeTimeFormatUnit] =
    days < 14
      ? [days, "day"]
      : days < 60
        ? [Math.floor(days / 7), "week"]
        : days < 350
          ? [Math.round(days / 30.5), "month"]
          : [Math.max(1, Math.floor(days / 365)), "year"];
  try {
    return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-n, unit);
  } catch {
    return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(-n, unit);
  }
}

const isSpecial = (ep: PlayEpisode) => ep.season < 1 || ep.imdbSeason === 0;

/** The story's episodes in order. Specials stand outside it: they have no place to stop at. */
export function recapRows(
  entries: RecapEntry[],
  watched: (ep: PlayEpisode, entryId: string) => boolean,
): RecapRow[] {
  return entries.flatMap(({ id, episodes }, order) =>
    episodes
      .filter((ep) => !isSpecial(ep))
      .sort((a, b) => a.season - b.season || a.episode - b.episode)
      .map((ep) => {
        const mapped = !!ep.imdbSeason && !!ep.imdbEpisode;
        const labelEpisode = mapped ? ep.imdbEpisode! : ep.episode;
        return {
          id,
          order,
          season: ep.season,
          episode: ep.episode,
          labelSeason: mapped ? ep.imdbSeason! : ep.season,
          labelEpisode,
          absolute: distinctAbsolute(ep.absoluteNumber, labelEpisode) ?? null,
          watched: watched(ep, id),
          source: ep,
        };
      }),
  );
}

const textKey = (text: string | null | undefined) =>
  (text ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** The same picture in another size is the same picture. */
function pictureKey(url: string | null | undefined): string {
  if (!url) return "";
  const path = url.split(/[?#]/)[0];
  return /\/t\/p\/[^/]+\//.test(path) ? path.slice(path.lastIndexOf("/")) : path;
}

let segmenter: Intl.Segmenter | null | undefined;

export function splitSentences(text: string): string[] {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return [];
  if (segmenter === undefined) {
    try {
      segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
    } catch {
      segmenter = null;
    }
  }
  const parts = segmenter
    ? [...segmenter.segment(flat)].map((s) => s.segment)
    : (flat.match(/[^.!?。！？।؟]+[.!?。！？।؟]*\s*/g) ?? [flat]);
  return parts.map((s) => s.trim()).filter(Boolean);
}

function lastWatched(rows: RecapRow[], end: number): number {
  let i = end - 1;
  while (i >= 0 && !rows[i].watched) i -= 1;
  return i;
}

/**
 * The last episode seen. One single episode far behind the others is a slip of the finger, not the
 * place in the story, unless that is just where the person goes on (`sure`).
 */
function lastSeen(rows: RecapRow[], end: number, sure: boolean): number {
  const stop = lastWatched(rows, end);
  if (sure || stop < 0) return stop;
  const before = lastWatched(rows, stop);
  return before >= 0 && stop - before > LARGE_GAP ? before : stop;
}

/**
 * A recap made of the texts of watched episodes only. It ends at the last one watched, or before
 * the one the person goes on with (`going`), whichever comes first: whoever starts again in
 * season 1 hears nothing of season 3. `finished` (the page, where that is the last one played on
 * this device) does not stop at an episode that was seen: another device may be further. `must` gives nothing when it is not in the list. Null when there is nothing to tell.
 */
export function buildRecap(
  rows: RecapRow[],
  options: {
    going?: (row: RecapRow) => boolean;
    finished?: boolean;
    must?: boolean;
    showTexts?: Array<string | null | undefined>;
    showArt?: Array<string | null | undefined>;
  } = {},
): Recap | null {
  let end = rows.length;
  if (options.going) {
    const at = rows.findIndex(options.going);
    if (at < 0 && options.must) return null;
    if (at >= 0 && !(options.finished && rows[at].watched)) end = at;
  }
  const stop = lastSeen(rows, end, !!options.must && end < rows.length && rows[end - 1]?.watched);
  // Nothing seen, or nothing left to see.
  if (stop < 0 || stop === rows.length - 1) return null;
  const told = rows.slice(0, stop + 1).filter((row) => row.watched);
  const toldRows = new Set(told);

  // What also belongs to an episode that is not told, to the whole show, or to several episodes
  // at once says more than this person has seen.
  const texts = new Set((options.showTexts ?? []).map(textKey));
  const names = new Set<string>();
  const pictures = new Set((options.showArt ?? []).map(pictureKey));
  const seenTexts = new Set<string>();
  for (const row of rows) {
    const text = textKey(row.source.overview);
    if (!toldRows.has(row) || seenTexts.has(text)) texts.add(text);
    seenTexts.add(text);
    if (toldRows.has(row)) continue;
    names.add(textKey(row.source.name));
    pictures.add(pictureKey(row.source.still));
  }

  const whole: RecapPart[] = [];
  const partRows: RecapRow[] = [];
  for (const row of told) {
    const { name, overview, still } = row.source;
    const text = overview?.trim();
    if (!text || isPlaceholderEpisodeText(text) || texts.has(textKey(text))) continue;
    const title = name?.trim();
    whole.push({
      season: row.labelSeason,
      episode: row.labelEpisode,
      absolute: row.absolute,
      title:
        title &&
        !isPlaceholderEpisodeText(title) &&
        !isGenericEpisodeName(title) &&
        !names.has(textKey(title))
          ? title
          : null,
      still: still && !pictures.has(pictureKey(still)) ? still : null,
      lines: [text],
    });
    partRows.push(row);
  }
  if (whole.length === 0) return null;

  const pick = new Set<number>();
  for (let i = Math.max(0, whole.length - LAST_EPISODES); i < whole.length; i++) pick.add(i);
  const seasonOf = (i: number) => `${partRows[i].order}:${whole[i].season}`;
  let earlier = 0;
  for (let i = whole.length - 2; i >= 0 && earlier < EARLIER_SEASONS; i--) {
    if (seasonOf(i) === seasonOf(i + 1)) continue;
    pick.add(i);
    earlier += 1;
  }
  const last = whole.length - 1;
  const parts = [...pick]
    .sort((a, b) => a - b)
    .map((i) => ({
      ...whole[i],
      lines: splitSentences(whole[i].lines[0]).slice(0, i === last ? LINES_LAST : LINES_BEFORE),
    }));
  const row = rows[stop];
  return {
    upTo: { season: row.labelSeason, episode: row.labelEpisode, absolute: row.absolute },
    parts,
    whole,
  };
}

export type StoryLine = { text: string; part: RecapPart };

/**
 * The sentences of every episode seen, in order, few enough to send at once. A long show keeps its
 * newest episodes whole and the first sentence of older ones, evenly thinned out when needed.
 */
export function storyLines(whole: RecapPart[], limit = STORY_CHARS): StoryLine[] {
  const recent = whole.slice(-12);
  const older = whole.slice(0, -12);
  const full = recent.flatMap((part) =>
    splitSentences(part.lines[0]).map((text) => ({ text: text.slice(0, 600), part })),
  );
  const out: StoryLine[] = [];
  let size = 0;
  for (const line of full.reverse()) {
    if (size + line.text.length > limit * 0.6) break;
    size += line.text.length;
    out.unshift(line);
  }
  const first = older.map((part) => ({
    text: (splitSentences(part.lines[0])[0] ?? "").slice(0, 300),
    part,
  }));
  const total = first.reduce((n, line) => n + line.text.length, 0);
  const step = Math.max(1, Math.ceil(total / (limit - size)));
  let kept = first.filter((line, i) => line.text && i % step === 0);
  while (kept.reduce((n, line) => n + line.text.length, 0) > limit - size)
    kept = kept.filter((_, i) => i % 2 === 0);
  return [...kept, ...out];
}
