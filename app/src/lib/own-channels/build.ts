import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode } from "@/lib/view";
import { isNextAired } from "@/lib/cw-resurface";
import { isAnimeId } from "@/lib/series-episodes";
import {
  carryOver,
  lineupAt,
  MAX_TITLES,
  type Lineup,
  type OwnChannel,
  type OwnItem,
} from "./schedule";

// Turns titles into what a channel needs to know of them: how long, and which episodes there are.

const DAY = 86_400_000;
const REFRESH_AFTER = 7 * DAY;
/** Two devices that don't have the same list would otherwise change the channel back and forth. */
const FOLLOW_AFTER = 12 * 3_600_000;
const AT_ONCE = 3;
const GUESS = { movie: 110, series: 45, anime: 24 };

export type Title = { id: string; type: "movie" | "series"; name: string; poster?: string };

/** The questions Pier's own metadata answers, so that tests can answer them. */
export type LookUp = {
  meta: (id: string, type: "movie" | "series") => Promise<Meta | null>;
  counts: (meta: Meta) => Promise<[number, number][]>;
  season: (meta: Meta, season: number) => Promise<PlayEpisode[]>;
  all: (meta: Meta) => Promise<PlayEpisode[]>;
};

function minutesOf(runtime: string | undefined): number | null {
  const hours = Number(runtime?.match(/(\d+)\s*h/i)?.[1] ?? 0);
  const rest = runtime?.match(/(\d+)\s*m/i)?.[1] ?? (hours ? 0 : runtime?.match(/\d+/)?.[0]);
  const minutes = hours * 60 + Number(rest ?? 0);
  return minutes >= 2 && minutes <= 600 ? minutes : null;
}

const isOut = (episode: PlayEpisode): boolean => isNextAired(false, episode.airDate);

function bySeason(episodes: PlayEpisode[]): [number, number][] {
  const counts = new Map<number, number>();
  for (const one of episodes)
    if (one.season > 0 && isOut(one)) counts.set(one.season, (counts.get(one.season) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => a - b);
}

async function episodesOut(
  meta: Meta,
  look: LookUp,
): Promise<{ e: [number, number][]; m?: number }> {
  if (!isAnimeId(meta.id)) {
    const seasons = (await look.counts(meta)).filter(([season, count]) => season > 0 && count > 0);
    // Only the end of the list can hold what isn't out yet.
    while (seasons.length) {
      const [season, count] = seasons.at(-1)!;
      const episodes = await look.season(meta, season);
      const out = episodes.length ? episodes.filter(isOut).length : count;
      if (out > 0) {
        seasons[seasons.length - 1] = [season, out];
        return { e: seasons };
      }
      seasons.pop();
    }
  }
  const all = await look.all(meta);
  const lengths = all
    .map((one) => one.runtime ?? 0)
    .filter((m) => m > 1)
    .sort((a, b) => a - b);
  return { e: bySeason(all), m: lengths[lengths.length >> 1] };
}

async function lookUpOne(title: Title, look: LookUp): Promise<OwnItem | null> {
  const meta = await look.meta(title.id, title.type).catch(() => null);
  const item: OwnItem = {
    i: title.id,
    t: title.type,
    n: title.name || meta?.name || title.id,
    m: 0,
  };
  const poster = title.poster ?? meta?.poster;
  if (poster && !/^tt\d+$/.test(title.id)) item.p = poster;
  let minutes = minutesOf(meta?.runtime);
  if (title.type === "series") {
    const found = await episodesOut(
      { ...meta, id: title.id, type: "series", name: item.n } as Meta,
      look,
    ).catch(() => null);
    if (!found?.e.length) return null;
    item.e = found.e;
    minutes = minutesOf(found.m ? String(Math.round(found.m)) : undefined) ?? minutes;
  }
  if (!minutes) {
    item.g = 1;
    minutes =
      title.type === "movie" ? GUESS.movie : GUESS[isAnimeId(title.id) ? "anime" : "series"];
  }
  item.m = minutes;
  return item;
}

export async function lookUp(
  titles: Title[],
  look: LookUp,
  {
    known,
    fresh = false,
    signal,
    onDone,
  }: {
    /** What is known already. It is kept when the look-up fails. */
    known?: ReadonlyMap<string, OwnItem>;
    /** Look up the known shows again too: they may have new episodes. */
    fresh?: boolean;
    signal?: AbortSignal;
    onDone?: (done: number) => void;
  } = {},
): Promise<{ items: OwnItem[]; left: string[] }> {
  const wanted = [...new Map(titles.map((title) => [title.id, title])).values()].slice(
    0,
    MAX_TITLES,
  );
  const found: (OwnItem | null)[] = Array.from({ length: wanted.length }, () => null);
  let next = 0;
  let done = 0;
  const work = async () => {
    while (next < wanted.length && !signal?.aborted) {
      const at = next++;
      const had = known?.get(wanted[at].id) ?? null;
      const keep = had && !(fresh && had.t === "series") && !(fresh && had.g);
      const now = keep ? had : ((await lookUpOne(wanted[at], look)) ?? had);
      // A guess never takes the place of a length somebody gave.
      found[at] = now?.g && had && !had.g ? { ...now, m: had.m, g: undefined } : now;
      onDone?.(++done);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return {
    items: found.filter((item) => item !== null),
    left: wanted.filter((_, at) => !found[at]).map((title) => title.name),
  };
}

/** The channel with this lineup in place of what was to begin at the same time or later. */
const withLineup = (channel: OwnChannel, lineup: Lineup, at: number): OwnChannel => ({
  ...channel,
  at,
  lineups: [...channel.lineups.filter((one) => one.since < lineup.since), lineup],
});

/** Changes when a title comes or goes. */
export function titlesMark(titles: Title[]): string {
  let mark = 5381;
  for (const id of titles.map((title) => title.id).sort())
    for (let i = 0; i <= id.length; i++)
      mark = (Math.imul(mark, 33) ^ (id.charCodeAt(i) || 0)) >>> 0;
  return `${titles.length}-${mark.toString(36)}`;
}

const sameItems = (a: OwnItem[], b: OwnItem[]): boolean => {
  const plain = (items: OwnItem[]) =>
    JSON.stringify(items.map((item) => ({ ...item, o: undefined, p: undefined })));
  return plain(a) === plain(b);
};

/**
 * The channel after its list changed, or once a week for new episodes; null when nothing did.
 * `titles`: what the list holds, null when it is gone. It changes when the day (UTC) is over, so
 * that devices that notice at different hours still agree. Its time only goes up by one: whatever
 * a person changed or deleted on another device since then counts more.
 */
export async function followed(
  channel: OwnChannel,
  titles: Title[] | null,
  now: number,
  look: LookUp,
  signal?: AbortSignal,
): Promise<OwnChannel | null> {
  const last = channel.lineups.at(-1)!;
  const mark = titles?.length ? titlesMark(titles) : channel.seen;
  const listChanged = !!titles?.length && mark !== channel.seen;
  const age = now - (last.made ?? last.since);
  if (listChanged ? age < FOLLOW_AFTER : age < REFRESH_AFTER) return null;
  const known = new Map(last.items.map((item) => [item.i, item]));
  const fresh = age >= REFRESH_AFTER;
  const wanted: Title[] = titles?.length
    ? titles
    : last.items.map((item) => ({ id: item.i, type: item.t, name: item.n, poster: item.p }));
  const { items, left } = await lookUp(wanted, look, { known, fresh, signal });
  if (signal?.aborted || !items.length) return null;
  const midnight = (Math.floor(now / DAY) + 1) * DAY;
  // One that failed is tried again the next time.
  const seen = left.length ? channel.seen : mark;
  const base = { ...channel, ...(seen && { seen }) };
  const at = channel.at + 1;
  if (sameItems(items, last.items)) {
    if (left.length && !fresh) return null;
    return {
      ...base,
      at,
      lineups: [...channel.lineups.slice(0, -1), { ...last, made: now }],
    };
  }
  const lineup = carryOver(channel, midnight, { order: last.order, items });
  return withLineup(base, { ...lineup, made: now }, at);
}

/** What the editor made of it: it begins when the running title is over. */
export function edited(
  channel: OwnChannel,
  next: Pick<Lineup, "order" | "items">,
  now: number,
): OwnChannel {
  const current = lineupAt(channel, now)!;
  const at = Math.max(now, channel.at + 1);
  if (current.order === next.order && sameItems(current.items, next.items))
    return {
      ...channel,
      at,
      lineups: channel.lineups.filter((lineup) => lineup.since <= current.since),
    };
  return withLineup(channel, carryOver(channel, now, next), at);
}
