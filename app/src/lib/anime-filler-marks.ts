import { fillerList } from "./anime-fillers";
import { animeCatalogRequest } from "./providers/anime-catalog-client";
import type { KitsuEpisode } from "./providers/kitsu";

/**
 * Which episodes are filler, the same way in every Pier app:
 * 1. what the episodes' own source (AniZip) already marked;
 * 2. otherwise MyAnimeList's list of this season, one request per hundred episodes, kept for weeks;
 * 3. only when MyAnimeList has no list, animefillerlist.com, as the downloads use it.
 * Whatever doesn't fit gives no mark: a wrong one is worse than none.
 */

const CACHE_KEY = "harbor.animefillercache.v2.mal";
const DAY = 24 * 60 * 60 * 1000;
const KEEP_DONE_MS = 28 * DAY;
const KEEP_AIRING_MS = 7 * DAY;
const KEEP_FAILED_MS = 6 * 60 * 60 * 1000;
const PAGES = 12;

type Season = {
  /** Number of each filler episode, with the day it was shown first. */
  filler: Array<[number, string]>;
  /** The last number of the list, 0 when there is no list. */
  last: number;
  until: number;
};

function readCache(): Record<string, Season> {
  try {
    return (JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}") as Record<string, Season>) ?? {};
  } catch {
    return {};
  }
}

type MalRow = { mal_id?: number; aired?: string | null; filler?: boolean };

async function askMal(malId: number): Promise<Season> {
  const filler: Season["filler"] = [];
  let last = 0;
  let newest = 0;
  for (let page = 1; page <= PAGES; page++) {
    const answer = (await animeCatalogRequest<MalRow[]>(
      `/anime/${malId}/episodes?page=${page}`,
    )) as { data: MalRow[]; pagination?: { has_next_page?: boolean } };
    for (const row of answer.data) {
      if (typeof row.mal_id !== "number") continue;
      last = Math.max(last, row.mal_id);
      newest = Math.max(newest, Date.parse(row.aired ?? "") || 0);
      if (row.filler === true) filler.push([row.mal_id, (row.aired ?? "").slice(0, 10)]);
    }
    if (!answer.pagination?.has_next_page) break;
  }
  const airing = last === 0 || Date.now() - newest < 60 * DAY;
  return { filler, last, until: Date.now() + (airing ? KEEP_AIRING_MS : KEEP_DONE_MS) };
}

const asking = new Map<number, Promise<Season | null>>();

function malSeason(malId: number): Promise<Season | null> {
  const kept = readCache()[malId];
  if (kept && kept.until > Date.now()) return Promise.resolve(kept);
  const running = asking.get(malId);
  if (running) return running;
  const ask = askMal(malId)
    .catch(() => (kept ? { ...kept, until: Date.now() + KEEP_FAILED_MS } : null))
    .then((season) => {
      if (season) {
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ ...readCache(), [malId]: season }));
        } catch {}
      }
      return season;
    })
    .finally(() => asking.delete(malId));
  asking.set(malId, ask);
  return ask;
}

const near = (a: number, b: number) => a > 0 && b > 0 && Math.abs(a - b) <= 2;

/** Both days known and more than a few apart: another episode has this number there. */
function otherDay(a: string, b: string | null): boolean {
  const apart = Math.abs(Date.parse(a) - Date.parse(b ?? ""));
  return apart > 4 * DAY;
}

export async function markFiller(episodes: KitsuEpisode[], malId: number | null): Promise<void> {
  // A special is never part of the story's own count.
  const own = episodes.filter((ep) => ep.seasonNumber !== 0 && ep.number > 0);
  for (const ep of episodes) if (ep.filler && !own.includes(ep)) ep.filler = undefined;
  if (own.length === 0 || own.some((ep) => ep.filler) || !malId) return;
  const now = Date.now();
  // Episodes without a day can be still to come, or simply have none: either count will do.
  const lasts = [
    own.filter((ep) => Date.parse(ep.airdate ?? "") <= now),
    own.filter((ep) => !(Date.parse(ep.airdate ?? "") > now)),
  ].map((some) => Math.max(0, ...some.map((ep) => ep.number)));
  const sameLength = (last: number) => lasts.some((own) => near(last, own));

  const season = await malSeason(malId);
  // A long show can be cut into more or fewer seasons there, and its numbers mean others then.
  if (season && season.last > 0) {
    if (!sameLength(season.last)) return;
    const days = new Map(season.filler);
    for (const ep of own) {
      const day = days.get(ep.number);
      if (day !== undefined && !otherDay(day, ep.airdate)) ep.filler = true;
    }
    return;
  }

  // Not reached is not the same as "has no list": then nothing else is asked either.
  if (!season) return;
  const list = await fillerList(malId);
  if (!list.last) return;
  const filler = new Set(list.fillers);
  const mixed = new Set(list.mixed ?? []);
  const alone = sameLength(list.last);
  for (const ep of own) {
    const number = alone ? ep.number : ep.absoluteNumber;
    if (number == null || number > list.last) continue;
    if (filler.has(number)) ep.filler = true;
    else if (mixed.has(number)) ep.fillerMixed = true;
  }
}
