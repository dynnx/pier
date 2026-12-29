import { CALENDAR_SOURCE, calendarEvent, calendarState, countryName } from "./calendar-sports";
import type { SportsGame } from "./espn-types";
import { involvesTeam, type FavouriteTeam } from "./favourites";
import { isLiveNow } from "./front-page";
import { eventCards } from "./hub-cache";
import { diverseEvents, featuredEvents } from "./hub-discovery";
import { hubLeague } from "./hub-data";

const DAY = 86_400_000;
const COMING_LIMIT = 18;

const followed = (game: SportsGame, teams: readonly FavouriteTeam[]) =>
  teams.some((team) => involvesTeam(game, team));

/** Today as YYYY-MM-DD, by the reader's clock. */
export function localDay(now: number): string {
  const day = new Date(now);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/** An event of the season calendar that has begun and is not over. */
export function isUnderWay(game: SportsGame, now: number): boolean {
  if (game.source !== CALENDAR_SOURCE) return false;
  const event = calendarEvent(game.id);
  return !!event && calendarState(event, localDay(now)) === "now";
}

/** Sports where the event has the name, not the two sides. */
export const EVENT_GROUPS = new Set(["combat", "boxing", "esports", "golf", "motorsport"]);

export function isEvent(game: SportsGame): boolean {
  return (
    !!game.context?.name &&
    (!game.away.name || EVENT_GROUPS.has(hubLeague(game.league)?.group ?? ""))
  );
}

/**
 * The one on top: a followed team's live game, any live game, a followed team's next within a day,
 * an event under way, then whatever comes next in time.
 */
export function pickBigPicture(
  games: SportsGame[],
  teams: readonly FavouriteTeam[],
  now: number,
): SportsGame | undefined {
  const live = games.filter(isLiveNow);
  const coming = eventCards(games.filter((game) => game.state === "pre" && game.startMs > now));
  return (
    live.find((game) => followed(game, teams)) ??
    featuredEvents(live, [])[0] ??
    coming.find((game) => game.startMs - now < DAY && followed(game, teams)) ??
    games.find((game) => isUnderWay(game, now)) ??
    coming[0]
  );
}

/** Varied enough that a daily league can't fill the row, and always in date order. */
export function comingUp(games: SportsGame[], limit = COMING_LIMIT): SportsGame[] {
  const inTime = [...games].sort((a, b) => a.startMs - b.startMs);
  return diverseEvents(inTime, limit).sort((a, b) => a.startMs - b.startMs);
}

/** The month and the days for the big date: "January" over "8–10". */
export function eventDays(
  game: SportsGame,
  locale: string,
  end = game.source === CALENDAR_SOURCE ? calendarEvent(game.id)?.end : undefined,
): { month: string; days: string; dateTime: string } {
  const utc = game.dateOnly ? ({ timeZone: "UTC" } as const) : {};
  const from = new Date(game.dateOnly ? `${game.dateOnly}T12:00:00Z` : game.startMs);
  const to = game.dateOnly && end && end > game.dateOnly ? new Date(`${end}T12:00:00Z`) : undefined;
  const month = (date: Date) => date.toLocaleDateString(locale, { month: "long", ...utc });
  const number = new Intl.NumberFormat(locale, { useGrouping: false });
  const day = (date: Date) => number.format(game.dateOnly ? date.getUTCDate() : date.getDate());
  const months = to && month(to) !== month(from) ? `${month(from)} – ${month(to)}` : month(from);
  return {
    month: months,
    days: to ? `${day(from)}–${day(to)}` : day(from),
    dateTime: game.dateOnly ?? from.toISOString(),
  };
}

/** The last day of an event under way, as "Sunday". */
export function lastDay(game: SportsGame, locale: string): string {
  const end = calendarEvent(game.id)?.end;
  if (!end) return "";
  return new Date(`${end}T12:00:00Z`).toLocaleDateString(locale, {
    weekday: "long",
    timeZone: "UTC",
  });
}

/** City and country in the reader's language, or the venue the feed names. */
export function eventPlace(game: SportsGame, locale: string): string {
  const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
  return event
    ? `${event.city}, ${countryName(event.country, locale)}`
    : (game.context?.venue ?? "");
}

/** The first three of a race or leaderboard. Empty while the order is hidden or not published. */
export function leaders(game: SportsGame): string[] {
  if (game.scoreCovered) return [];
  return (game.field ?? []).slice(0, 3).map((side) => side.name);
}
