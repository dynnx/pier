const DAY_MS = 86400000;

const airDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const airDateShortFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function formatAirDate(value: string | null | undefined): string {
  if (!value) return "";
  const d = localDate(value);
  if (Number.isNaN(d.getTime())) return "";
  return airDateFormatter.format(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

export function formatAirDateShort(value: string | null | undefined): string {
  if (!value) return "";
  const d = localDate(value);
  if (Number.isNaN(d.getTime())) return "";
  return airDateShortFormatter.format(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

export function relativeTime(ts: number | null | undefined): string {
  if (!ts) return "";
  const sec = Math.round((Date.now() - ts) / 1000);
  if (sec < 45) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 7) return `${day}d ago`;
  const wk = Math.round(day / 7);
  if (wk < 5) return `${wk}w ago`;
  const mo = Math.round(day / 30);
  if (mo < 12) return `${mo}mo ago`;
  return `${Math.round(day / 365)}y ago`;
}

/**
 * A plain day, or midnight in London, which is how lists write one, is that day on the calendar
 * everywhere. A real air time follows the clock here: 2 in the night in London is still the
 * evening before in New York.
 */
export function localDate(value: string): Date {
  const at = new Date(value);
  if (at.getTime() % DAY_MS !== 0) return at;
  return new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
}

/**
 * A real air time as text, for every source that gives moments and not days, such as AniList. One
 * exactly at midnight in London, 9 in the morning in Tokyo, is written a thousandth of a second
 * later: that is how the text says it is no plain day.
 */
export function airTime(at: number): string {
  return new Date(at % DAY_MS === 0 ? at + 1 : at).toISOString();
}

const DATE_KEYS = ["released", "firstAired", "airDateUtc", "airDate"] as const;
type Dated = Partial<Record<(typeof DATE_KEYS)[number], string | null>>;
const checked = new WeakSet<object>();

/**
 * Eight in the evening in New York is midnight in London all summer. When another episode of the
 * show has a real time, midnight is one too, and is marked as such here, where the whole list is known.
 */
export function markAirTimes<T extends Dated>(episodes: T[] | null | undefined): void {
  if (!Array.isArray(episodes) || checked.has(episodes)) return;
  checked.add(episodes);
  const midnights: [T, (typeof DATE_KEYS)[number], number][] = [];
  let timed = false;
  for (const episode of episodes)
    for (const key of DATE_KEYS) {
      const value = episode?.[key];
      if (typeof value !== "string" || !value.includes("T")) continue;
      const at = Date.parse(value);
      if (Number.isNaN(at)) continue;
      if (at % DAY_MS === 0) midnights.push([episode, key, at]);
      else timed = true;
    }
  if (timed) for (const [episode, key, at] of midnights) (episode as Dated)[key] = airTime(at);
}

export function daysFromTodayLocal(value: string | null | undefined): number | null {
  if (!value) return null;
  const at = localDate(value);
  if (Number.isNaN(at.getTime())) return null;
  const air = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((air.getTime() - today.getTime()) / DAY_MS);
}

/**
 * Whether an episode may still be on its way. A list that only knows the day writes the midnight it
 * begins with, hours before the episode, so up to a day later a source that knows the time is asked.
 */
export function mayStillAir(value: string | null | undefined): boolean {
  return !!value && Date.parse(value) + DAY_MS > Date.now();
}

/** The moment something is out here: a plain day from midnight, a real air time at that time. NaN without a date. */
export function outAt(value: string | null | undefined): number {
  return value ? localDate(value).getTime() : NaN;
}

/** A plain day is out from midnight here, a real air time from that second on. */
export function isUpcomingDate(date: string | null | undefined): boolean {
  return !!date && Math.floor(localDate(date).getTime() / 1000) > Math.floor(Date.now() / 1000);
}
