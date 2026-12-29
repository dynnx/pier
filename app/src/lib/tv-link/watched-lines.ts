import { canonical, type Json, type SyncItems } from "./sync";

/**
 * Watched ticks as every Pier app keeps them on GitHub: "seen|<title>" for a film and
 * "seen|<title>|<season>" for a season. tools/parity/KEYS.md describes the format and
 * tools/parity/examples/seen.json holds the examples all apps are tested against.
 */
export const SEEN = "seen|";

/** Episode number, then the second it was ticked, or minus the second it was unticked. */
export type Ticks = Record<string, number>;
export type TicksByKey = Record<string, Ticks>;

/** A film's one entry, and the season of an anime entry that has no seasons. */
const NONE = "0";
/** In milliseconds this is the last time the sync format can hold. */
const LAST_SECOND = 4_503_599_627_370;
const KEY = /^seen\|(tt\d+|(?:kitsu|mal|anilist|anidb):\d+)(?:\|(\d{1,5}))?$/;
const SHOW = /^(tt\d+):(\d{1,5}):(\d{1,5})$/;
const ANIME = /^((?:kitsu|mal|anilist|anidb):\d+):(\d{1,5})$/;
const TITLE = /^(?:tt\d+|(?:kitsu|mal|anilist|anidb):\d+)$/;

const bag = (value: unknown): Record<string, Json> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Json>)
    : {};

const isTick = (episode: string, at: unknown): at is number =>
  /^(?:0|[1-9]\d{0,4})$/.test(episode) &&
  typeof at === "number" &&
  Number.isInteger(at) &&
  at !== 0 &&
  Math.abs(at) <= LAST_SECOND;

/** Where a video is kept, or null for an id that stays on this device. */
export function placeOf(video: string): { key: string; episode: string } | null {
  if (TITLE.test(video)) return { key: SEEN + video, episode: NONE };
  const show = SHOW.exec(video);
  if (show) return { key: `${SEEN}${show[1]}|${Number(show[2])}`, episode: `${Number(show[3])}` };
  const anime = ANIME.exec(video);
  return anime ? { key: `${SEEN}${anime[1]}|${NONE}`, episode: `${Number(anime[2])}` } : null;
}

/** The title and season of a key, or null for one only a newer version knows. */
export function readSeenKey(key: string): { title: string; season: string | null } | null {
  const parts = KEY.exec(key);
  return parts ? { title: parts[1], season: parts[2] ?? null } : null;
}

export function ticksOf(value: unknown): Ticks {
  return Object.fromEntries(
    Object.entries(bag(bag(value).e)).filter((entry): entry is [string, number] =>
      isTick(...entry),
    ),
  );
}

/** Per episode the later one counts. In the same second, watched wins. */
export function joinTicks(a: Ticks, b: Ticks): Ticks {
  const out = { ...a };
  for (const [episode, at] of Object.entries(b)) {
    const held = out[episode] ?? 0;
    if (Math.abs(at) > Math.abs(held) || (Math.abs(at) === Math.abs(held) && at > held))
      out[episode] = at;
  }
  return out;
}

/**
 * The time a change made here gets. Always later than what it replaces, also when that came
 * from a clock that runs ahead.
 */
export const changeAt = (held: number | undefined, now: number): number =>
  Math.min(LAST_SECOND, Math.max(Math.floor(now / 1000), Math.abs(held ?? 0) + 1));

/**
 * What the store on this device says, with a time for each. Only `unticked`, which a person did,
 * unticks: an episode that is merely missing keeps what was known. On the very first round
 * nobody knows when the ticks were made, so any real change elsewhere is newer. `again` is for
 * marks that are known to be newer than the ones held.
 */
export function stampTicks(
  known: TicksByKey,
  watched: Iterable<string>,
  unticked: Iterable<string>,
  now: number,
  first: boolean,
  again = false,
): TicksByKey {
  const out: TicksByKey = Object.fromEntries(
    Object.entries(known).map(([key, ticks]) => [key, { ...ticks }]),
  );
  const put = (video: string, on: boolean): void => {
    const place = placeOf(video);
    if (!place) return;
    const ticks = (out[place.key] ??= {});
    const held = ticks[place.episode];
    if (held !== undefined && held > 0 === on && !again) return;
    const at = first ? 1 : changeAt(held, now);
    ticks[place.episode] = on ? at : -at;
  };
  for (const video of unticked) put(video, false);
  for (const video of watched) put(video, true);
  return out;
}

export type WatchedRound = {
  /** What the file is missing. */
  news: SyncItems;
  local: TicksByKey;
  /** The file would untick far more than a person does: nothing was taken or written. */
  stopped: boolean;
};

/**
 * Adds up the ticks in the file and the ones here. With `hold`, a round with far too many unticks
 * goes on without them: those episodes stay as they are here.
 */
export function watchedRound(
  items: Record<string, unknown>,
  local: TicksByKey,
  hold = false,
): WatchedRound {
  const joined: TicksByKey = { ...local };
  for (const [key, item] of Object.entries(items)) {
    if (!readSeenKey(key)) continue;
    const theirs = ticksOf(bag(item).v);
    if (Object.keys(theirs).length > 0) joined[key] = joinTicks(local[key] ?? {}, theirs);
  }
  const held = tooManyUnticks(local, joined);
  if (held.length > 0 && !hold) return { news: {}, local, stopped: true };

  const news: SyncItems = {};
  for (const [key, ticks] of Object.entries(joined)) {
    if (Object.keys(ticks).length === 0) continue;
    const theirs = bag(bag(items[key]).v);
    const v: Json = { ...theirs, e: { ...bag(theirs.e), ...ticks } };
    if (canonical(v) === canonical(theirs)) continue;
    news[key] = { at: Math.max(...Object.values(ticks).map(Math.abs)) * 1000, v };
  }
  const here = { ...joined };
  for (const [key, episode] of held) here[key] = { ...here[key], [episode]: local[key][episode] };
  return { news, local: here, stopped: false };
}

/**
 * The unticks from the file, when there are far more than a person does. Titles unticked in the
 * same second are one thing the person did.
 */
function tooManyUnticks(
  before: TicksByKey,
  after: TicksByKey,
): Array<[key: string, episode: string]> {
  const titles = new Set<string>();
  const lost = new Map<string, Set<number>>();
  const all: Array<[string, string]> = [];
  for (const [key, ticks] of Object.entries(before)) {
    const title = readSeenKey(key)?.title ?? key;
    for (const [episode, at] of Object.entries(ticks)) {
      if (at < 0) continue;
      titles.add(title);
      const now = after[key]?.[episode] ?? at;
      if (now >= 0) continue;
      lost.set(title, (lost.get(title) ?? new Set()).add(now));
      all.push([key, episode]);
    }
  }
  const acts = new Set(
    [...lost].map(([title, times]) => (times.size === 1 ? `at ${[...times][0]}` : title)),
  );
  return acts.size > 20 && lost.size * 4 > titles.size ? all : [];
}
