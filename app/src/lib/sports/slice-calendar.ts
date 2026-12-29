import type { SportsGame } from "./espn-types";

/** TheSportsDB's zone-less event timestamps are UTC, not the viewer's local time. */
export function sportsDbTimestamp(
  timestamp: string | null | undefined,
  date: string | null | undefined,
  time: string | null | undefined,
) {
  const raw = timestamp || `${date}T${time || "00:00:00"}`;
  return Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}Z`);
}

export function isGameOnLocalDay(game: Pick<SportsGame, "startMs">, day: string) {
  const date = new Date(game.startMs);
  return (
    date.getFullYear() === Number(day.slice(0, 4)) &&
    date.getMonth() + 1 === Number(day.slice(4, 6)) &&
    date.getDate() === Number(day.slice(6, 8))
  );
}

const DAY_FORMAT: Intl.DateTimeFormatOptions = {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
};

/** Scoreboards file a game under its day in the eastern United States. */
export function easternDay(ms: number): string {
  try {
    return new Intl.DateTimeFormat("en-CA", DAY_FORMAT).format(new Date(ms)).replaceAll("-", "");
  } catch {
    return new Date(ms).toISOString().slice(0, 10).replaceAll("-", "");
  }
}

/**
 * The scoreboards that hold the viewer's day. In Berlin its first hours are still the day before in
 * New York. One is enough where the two days differ by an hour or so.
 */
export function boardDays(day: string): string[] {
  const start = new Date(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8)).getTime();
  if (!Number.isFinite(start)) return [day];
  return [...new Set([easternDay(start), easternDay(start + 22 * 3_600_000)])];
}

/** Longer than any game runs in one go. */
const LONGEST_GAME = 12 * 3_600_000;

const isToday = (day: string, now: number) => isGameOnLocalDay({ startMs: now }, day);

/** The boards of a game still being played now, whatever day it began. None for another day. */
export const playingBoards = (day: string, now = Date.now()): string[] =>
  isToday(day, now) ? [...new Set([easternDay(now - LONGEST_GAME), easternDay(now)])] : [];

/** Begins on this day, or is being played while this day is today. */
const belongsToDay = (game: SportsGame, day: string) =>
  isGameOnLocalDay(game, day) || (game.state === "in" && isToday(day, Date.now()));

/** Two scoreboards hold more than one day. A fight card that runs past midnight stays whole. */
export function gamesOnLocalDay(games: SportsGame[], day: string): SportsGame[] {
  const today = games.filter((game) => !game.startMs || belongsToDay(game, day));
  const events = new Set(today.map((game) => game.context?.id).filter(Boolean));
  return games.filter((game) => today.includes(game) || events.has(game.context?.id));
}

export const tournamentDay = (games: SportsGame[], day: string) =>
  games.filter((game) => belongsToDay(game, day));

/** Tournament scoreboards include earlier rounds; apply the day to each match. */
export function filterCachedTournament(key: string, games: SportsGame[]) {
  const [league, day, mode] = key.split("@");
  if (mode !== "day" || !["TENNIS", "TENNIS_WTA"].includes(league)) return games;
  const filtered = tournamentDay(games, day);
  return filtered.length === games.length ? games : filtered;
}
