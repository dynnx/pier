import { CALENDAR_SOURCE } from "./calendar-sports";
import type { SportsGame, SportsSide } from "./espn-types";
import type { EsportsMatch } from "./esports-feeds";
import { coverScore, uncovered } from "./hide-scores";
import { esportsColors, sportColors } from "./known-colors";
import { isEvent, localDay } from "./sports-page";
import { apart, fieldColor, paintOf, shade, splitPaint, type TeamPaint } from "./team-colors";
import { daysBetween, gameSpan } from "./today-page";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAYS = 7;

const ENDED = /^(final([ /]+(\d*ot|so|\d+))?|ft|full[ -]time|ended|finished)$/i;

/**
 * A feed can call a game live for a while after it ended: its text already says so, or one side has
 * won the maps it needs. Such a game counts as over here.
 */
export function settled(game: SportsGame, match?: EsportsMatch): SportsGame {
  if (game.state !== "in") return game;
  const full = uncovered(game);
  // The Dota feed counts kills, not maps. In a match of one map, some feeds count its rounds.
  const most = match && match.game !== "dota2" ? (match.bestOf ?? 0) : 0;
  const over = match
    ? most > 1 && match.teams.some((team) => team.score === Math.floor(most / 2) + 1)
    : !isEvent(full) && ENDED.test(full.detail.trim());
  if (!over) return game;
  const done: SportsGame = { ...full, state: "post" };
  return game.scoreCovered ? coverScore(done) : done;
}

export type Size = "xl" | "l" | "m" | "s" | "xs";

const isEsports = (game: SportsGame) => game.source === "esports-arena" || game.source === "opendota";

const colorsOf = (side: SportsSide, esports: boolean) => {
  const own = [side.color, side.altColor].filter(Boolean);
  return own.length || !esports ? own : esportsColors(side.name);
};

/** The colours of both halves. */
export function duelPaint(game: SportsGame): { away: TeamPaint; home: TeamPaint } {
  const esports = isEsports(game);
  return splitPaint(colorsOf(game.away, esports), colorsOf(game.home, esports), sportColors(game));
}

/** Colours for places next to each other. One without its own takes a shade of the sport's. */
export function rowPaint(colors: readonly (string | undefined)[], base: string): TeamPaint[] {
  let before: string | undefined;
  let bare = 0;
  return colors.map((color) => {
    const own = fieldColor(color) ?? shade(base, bare++);
    before = before ? apart(own, before) : own;
    return paintOf(before);
  });
}

const number = (score: string) => (/^\d+$/.test(score.trim()) ? Number(score) : undefined);

/** How far the leading side pushes the seam, in percent. Nothing when a score is covered or isn't a number. */
export function seamPush(away: string, home: string): number {
  const [a, b] = [number(away), number(home)];
  if (a === undefined || b === undefined || a === b) return 0;
  return ((a - b) / Math.max(a, b)) * 6;
}

/** What stands large for a side: its code, or its short name in a size that fits, never cut. */
export function labelOf(side: SportsSide, person = false): { text: string; size: Size; full?: string } {
  const name = side.name || side.shortName || side.abbr;
  const last = name.trim().split(/\s+/).at(-1) ?? name;
  const code = side.abbr && side.abbr.length <= 5 ? side.abbr : side.shortName || name;
  const text = person && !side.undecided ? last : code;
  const long = Math.max(text.length, 0);
  const size: Size = long <= 3 ? "xl" : long <= 5 ? "l" : long <= 11 ? "m" : long <= 16 ? "s" : "xs";
  return { text, size, ...(name && name !== text ? { full: name } : {}) };
}

export function scoreSize(away: string, home: string): Size {
  const long = Math.max(away.length, home.length);
  return long <= 1 ? "xl" : long === 2 ? "l" : long === 3 ? "m" : long <= 6 ? "s" : "xs";
}

export type CountPart = { n: number; unit: "day" | "hour" | "minute" };

/** What is left until a start: hours and minutes within a day, then days of the calendar. */
export function countdown(ms: number, now: number): CountPart[] {
  const left = Math.max(MINUTE, ms - now);
  if (left >= 24 * HOUR) return [{ n: daysBetween(localDay(now), localDay(ms)), unit: "day" }];
  const hours = Math.floor(left / HOUR);
  const minutes = Math.floor((left % HOUR) / MINUTE);
  return [
    ...(hours ? [{ n: hours, unit: "hour" as const }] : []),
    ...(minutes || !hours ? [{ n: minutes, unit: "minute" as const }] : []),
  ];
}

export type NightDay = { day: string; games: SportsGame[] };

/** Seven days from today, each with what is on. An event of several days stands on each. */
export function weekDays(games: SportsGame[], now: number): NightDay[] {
  const first = localDay(now);
  const days: NightDay[] = Array.from({ length: DAYS }, (_, i) => ({
    day: new Date(Date.parse(`${first}T12:00:00Z`) + i * 24 * HOUR).toISOString().slice(0, 10),
    games: [],
  }));
  for (const game of games) {
    const { start, end } = gameSpan(game);
    // A game still on after midnight belongs to today.
    const from = game.state === "in" ? 0 : daysBetween(first, start);
    const to = Math.max(from, daysBetween(first, game.source === CALENDAR_SOURCE ? end : start));
    for (let i = Math.max(0, from); i <= Math.min(DAYS - 1, to); i++) days[i].games.push(game);
  }
  const rank = { in: 0, pre: 1, post: 2 };
  for (const { games: list } of days)
    list.sort(
      (a, b) =>
        rank[a.state] - rank[b.state] ||
        Number(a.dateOnly !== undefined) - Number(b.dateOnly !== undefined) ||
        a.startMs - b.startMs,
    );
  return days;
}

const FULL = 12;
const OUT = 8;

/** A long day: the first games and those of followed teams, the rest closed up by league. */
export function foldDay(
  games: SportsGame[],
  mine: (game: SportsGame) => boolean,
): { open: SportsGame[]; folded: { league: string; games: SportsGame[] }[] } {
  if (games.length <= FULL) return { open: games, folded: [] };
  const first = new Set([...games.filter(mine), ...games.filter((game) => !mine(game))].slice(0, OUT));
  const folded = new Map<string, SportsGame[]>();
  for (const game of games)
    if (!first.has(game)) folded.set(game.league, [...(folded.get(game.league) ?? []), game]);
  return {
    open: games.filter((game) => first.has(game)),
    folded: [...folded].map(([league, list]) => ({ league, games: list })),
  };
}
