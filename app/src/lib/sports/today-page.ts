import { CALENDAR_SOURCE, calendarEvent } from "./calendar-sports";
import type { SportsGame } from "./espn-types";
import { eventCards } from "./hub-cache";
import { hubLeague } from "./hub-data";
import type { F1Standing } from "./f1-data";
import { samePerson } from "./person-name";
import { localDay } from "./sports-page";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "in 2 days", "in 1 hr, 48 min", "in 12 min". */
export function until(ms: number, now: number, locale: string): string {
  const left = Math.max(0, ms - now);
  const words = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  if (left < HOUR) return words.format(Math.max(1, Math.floor(left / MINUTE)), "minute");
  if (left < 10 * HOUR && new Date(ms).toDateString() === new Date(now).toDateString()) {
    const hours = Math.floor(left / HOUR);
    const minutes = Math.floor((left % HOUR) / MINUTE);
    // Only where the words stand before the number can the minutes follow it.
    if (words.formatToParts(hours, "hour")[0].type !== "literal")
      return words.format(Math.max(1, Math.round(left / HOUR)), "hour");
    return minutes
      ? `${words.format(hours, "hour")} ${new Intl.NumberFormat(locale, { style: "unit", unit: "minute" }).format(minutes)}`
      : words.format(hours, "hour");
  }
  return awayInDays(daysBetween(localDay(now), localDay(ms)), locale);
}

const FIGHTS = new Set(["combat", "boxing"]);

export const isFight = (game: SportsGame): boolean =>
  FIGHTS.has(hubLeague(game.league)?.group ?? "");

/** A fight night is one event: the fight that is on, then the main one still to come, then the last. */
export function oneCard(games: SportsGame[]): SportsGame[] {
  const fights = games.filter(isFight);
  if (fights.length < 2) return games;
  const nights = new Map<string, SportsGame[]>();
  for (const game of fights) {
    const key = game.context?.id ? `${game.source}:${game.league}:${game.context.id}` : game.id;
    nights.set(key, [...(nights.get(key) ?? []), game]);
  }
  const kept = new Set(
    [...nights.values()].flatMap((night) => {
      const on = (state: SportsGame["state"]) => night.filter((game) => game.state === state);
      return eventCards([on("in"), on("pre")].find((list) => list.length) ?? night);
    }),
  );
  return games.filter((game) => !isFight(game) || kept.has(game));
}

export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

export function awayInDays(days: number, locale: string): string {
  const words = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  return days < 21 ? words.format(days, "day") : words.format(Math.round(days / 7), "week");
}

/** First and last day of an event, by the reader's clock when it has a start time. */
export function gameSpan(game: SportsGame): { start: string; end: string } {
  const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
  if (event) return { start: event.start, end: event.end };
  const day = game.dateOnly ?? localDay(game.startMs);
  return { start: day, end: day };
}

/** Which day of a long event it is: 2 of 3. */
export function dayOf(game: SportsGame, now: number): { day: number; days: number } {
  const { start, end } = gameSpan(game);
  const days = daysBetween(start, end) + 1;
  return { day: Math.min(days, Math.max(1, daysBetween(start, localDay(now)) + 1)), days };
}

export type Placed<T> = { item: T; x: number; lane: number };

/** Puts labels of a set width on as few lines as they fit on without touching. */
export function placeLabels<T>(
  items: { item: T; x: number; width: number }[],
  total: number,
  gap = 16,
): Placed<T>[] {
  const ends: number[] = [];
  return [...items]
    .sort((a, b) => a.x - b.x)
    .map(({ item, x, width }) => {
      const at = Math.max(0, Math.min(x, total - width));
      let lane = ends.findIndex((end) => end + gap <= at);
      if (lane < 0) lane = ends.push(0) - 1;
      ends[lane] = at + width;
      return { item, x: at, lane };
    });
}

/** The hours the day line covers: what is on, what is left, and never less than eight hours. */
export function dayWindow(games: SportsGame[], now: number): { from: number; to: number } {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const starts = games.map((game) => game.startMs);
  const hour = (ms: number, up = false) => {
    const at = new Date(ms);
    at.setMinutes(0, 0, 0);
    return at.getTime() + (up && at.getTime() < ms ? HOUR : 0);
  };
  const from = hour(Math.min(now - HOUR, ...starts.filter((ms) => ms > now - 6 * HOUR)));
  const to = Math.min(midnight.getTime(), hour(Math.max(from + 8 * HOUR, ...starts.map((ms) => ms + 2 * HOUR)), true));
  return { from: Math.min(from, to - 8 * HOUR), to };
}

const RACE_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

export type TitleRow = {
  id: string;
  name: string;
  team: string;
  points: number;
  /** What the running order would add if the race ended now. */
  gain: number;
  place: number;
  /** Places won or lost against the table as published. */
  move: number;
};

/** The drivers' table, with the running order of a race under way counted in when there is one. */
export function titleRace(standings: F1Standing[], order?: readonly string[]): TitleRow[] {
  const names = (order ?? []).slice(0, RACE_POINTS.length);
  const rows = standings.map((row, i) => {
    const name = `${row.Driver.givenName} ${row.Driver.familyName}`;
    const placed = names.findIndex((item) => samePerson(item, name));
    const gain = placed < 0 ? 0 : RACE_POINTS[placed];
    return {
      id: row.Driver.driverId,
      name,
      team: row.Constructors.at(-1)?.name ?? "",
      points: Number(row.points) + gain,
      gain,
      before: i,
    };
  });
  return rows
    .sort((a, b) => b.points - a.points || a.before - b.before)
    .map(({ before, ...row }, i) => ({ ...row, place: i + 1, move: before - i }));
}

/** Points can only be counted when everyone in them is found in the table exactly once. */
export function canCount(standings: F1Standing[], order: readonly string[]): boolean {
  if (order.length < RACE_POINTS.length) return false;
  return order
    .slice(0, RACE_POINTS.length)
    .every(
      (name) =>
        standings.filter((row) =>
          samePerson(name, `${row.Driver.givenName} ${row.Driver.familyName}`),
        ).length === 1,
    );
}
