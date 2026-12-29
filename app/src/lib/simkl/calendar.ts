import { safeFetch as fetch } from "@/lib/safe-fetch";
import type { CalendarItem } from "@/lib/calendar";
import { isPartial, listsThatCame, markPartial } from "../calendar-partial";
import { localDateTimeFromIso } from "../calendar-time";
import { markAirTimes } from "../dates";
import { SIMKL_APP_NAME, SIMKL_APP_VERSION, SIMKL_CLIENT_ID } from "./config";
import { parseSimklCalendar, type SimklCdnItem } from "./calendar-data";
export type { SimklCdnItem } from "./calendar-data";

const UA = `${SIMKL_APP_NAME}/${SIMKL_APP_VERSION}`;

function cdnUrl(path: string): string {
  return `https://data.simkl.in/calendar/v2/${path}?client_id=${SIMKL_CLIENT_ID}&app-name=${SIMKL_APP_NAME}&app-version=${SIMKL_APP_VERSION}`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Midnight in London is a real time too when the same show has other times. */
function marked(items: SimklCdnItem[]): SimklCdnItem[] {
  const shows = new Map<unknown, { airDate: string }[]>();
  const dated = items.map((item) => ({ airDate: item.date }));
  items.forEach((item, i) => {
    const show = item.ids?.simkl_id ?? item.title;
    shows.set(show, [...(shows.get(show) ?? []), dated[i]]);
  });
  shows.forEach((show) => markAirTimes(show));
  return items.map((item, i) => ({ ...item, date: dated[i].airDate }));
}

function mapCdnItem(item: SimklCdnItem, type: "tv" | "movie", isAnime: boolean): CalendarItem {
  const tmdbId = item.ids?.tmdb ? String(item.ids.tmdb) : null;
  const id =
    item.ids?.imdb ??
    (tmdbId
      ? type === "movie"
        ? `tmdb:movie:${tmdbId}`
        : `tmdb:tv:${tmdbId}`
      : `simkl:${item.ids?.simkl_id}`);

  let name = item.title;
  if (type === "tv" && item.episode?.season !== undefined && item.episode?.episode !== undefined) {
    name = `${item.title} S${pad(item.episode.season)}E${pad(item.episode.episode)}`;
  }

  const poster = item.poster
    ? `https://wsrv.nl/?url=https://simkl.in/posters/${item.poster}_m.webp&q=90`
    : null;

  return {
    id,
    imdbId: item.ids?.imdb ?? null,
    type,
    name,
    poster,
    background: null,
    releaseDate: localDateTimeFromIso(item.date).date,
    isAnime,
    overview: "",
    voteAverage: item.ratings?.simkl?.rating ?? 0,
  };
}

export async function fetchSimklCdnRolling(
  catalog: "tv" | "anime" | "movie",
): Promise<CalendarItem[]> {
  const filename = catalog === "movie" ? "movie_release.json" : `${catalog}.json`;
  try {
    const res = await fetch(cdnUrl(filename), { headers: { "User-Agent": UA } });
    if (!res.ok) return [];
    const data = parseSimklCalendar(await res.json());
    const type = catalog === "movie" ? "movie" : "tv";
    return data.map((item) => mapCdnItem(item, type, catalog === "anime"));
  } catch {
    return [];
  }
}

export async function fetchSimklCdnArchive(
  year: number,
  month: number,
  catalog: "tv" | "anime" | "movie",
): Promise<CalendarItem[]> {
  const filename = catalog === "movie" ? "movie_release.json" : `${catalog}.json`;
  const simklMonth = month + 1;
  const res = await fetch(cdnUrl(`${year}/${simklMonth}/${filename}`), {
    headers: { "User-Agent": UA },
  });
  // A month Simkl has no file for is empty; a server in trouble is not.
  if (res.status >= 500 || res.status === 429) throw new Error(`Simkl HTTP ${res.status}`);
  if (!res.ok) return [];
  const data = marked(parseSimklCalendar(await res.json()));
  const type = catalog === "movie" ? "movie" : "tv";
  return data.map((item) => mapCdnItem(item, type, catalog === "anime"));
}

const monthOf = (day: string | undefined) => (day ?? "").slice(0, 7);

/**
 * Simkl keeps a file for each month in London. An evening on the last day here can be the first
 * of the next month there, so the neighbour that reaches into this month is read too.
 */
async function fetchMonthHere(
  year: number,
  month: number,
  catalog: "tv" | "anime" | "movie",
): Promise<CalendarItem[]> {
  const here = `${year}-${pad(month + 1)}`;
  const west = Math.sign(new Date(year, month, 15).getTimezoneOffset());
  const beside = new Date(year, month + west);
  const [own, next] = await Promise.all([
    fetchSimklCdnArchive(year, month, catalog),
    west === 0
      ? []
      : fetchSimklCdnArchive(beside.getFullYear(), beside.getMonth(), catalog).catch(() => null),
  ]);
  const inMonth = (item: CalendarItem) => monthOf(item.releaseDate) === here;
  const mine = own.filter(inMonth);
  if (!next) return markPartial(mine);
  return [
    ...mine,
    ...next.filter(inMonth).filter((item) => !mine.some((known) => sameAiring(known, item))),
  ];
}

function sameAiring(a: CalendarItem, b: CalendarItem): boolean {
  return a.id === b.id && a.name === b.name && a.releaseDate === b.releaseDate;
}

const calendarCache = new Map<string, Promise<CalendarItem[]>>();

export function fetchSimklCdnCalendar(year: number, month: number): Promise<CalendarItem[]> {
  const cacheKey = `${year}-${month}`;
  let p = calendarCache.get(cacheKey);
  if (!p) {
    p = listsThatCame([
      fetchMonthHere(year, month, "tv"),
      fetchMonthHere(year, month, "anime"),
      fetchMonthHere(year, month, "movie"),
    ]).then(({ lists, complete }) => {
      const combined = lists.flat();
      combined.sort((a, b) => a.releaseDate.localeCompare(b.releaseDate));
      return complete && !lists.some(isPartial) ? combined : markPartial(combined);
    });
    calendarCache.set(cacheKey, p);
    const forget = () => calendarCache.delete(cacheKey);
    p.then((rows) => isPartial(rows) && forget(), forget);
  }
  return p;
}

export function clearCalendarCache() {
  calendarCache.clear();
}
