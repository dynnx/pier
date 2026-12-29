import type { SportsGame, SportsSide } from "@/lib/sports/espn-types";
import { getLeagueLabel } from "@/lib/sports/espn";
import { CALENDAR_SOURCE } from "@/lib/sports/calendar-sports";
import { shortScore } from "@/lib/sports/front-page";
import { hubLeague } from "@/lib/sports/hub-data";
import { overWord } from "@/lib/sports/event-status";
import { isEvent } from "@/lib/sports/sports-page";

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** The sport or league, without the word the picker adds to a calendar-only sport. */
export function leagueName(game: SportsGame, t: Translate): string {
  const league = hubLeague(game.league);
  if (!league) return game.league;
  if (game.source !== CALENDAR_SOURCE) return getLeagueLabel(league);
  const sport = league.labelEn.replace(/ calendar$/, "");
  return sport === league.labelEn ? getLeagueLabel(league) : t(sport);
}

export const clock = (ms: number, locale: string): string =>
  new Date(ms).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

export const nickname = (side: SportsSide): string => side.shortName || side.name || side.abbr;

/** What a card or row calls the game: an event's own name, or both sides. */
export function gameTitle(game: SportsGame, t: Translate): string {
  if (isEvent(game)) return game.context!.name;
  if (!game.away.name) return game.home.name;
  return `${nickname(game.away)} ${t("at")} ${nickname(game.home)}`;
}

export const channelOf = (game: SportsGame): string | undefined => game.broadcasts?.[0];

/** A score with a size that keeps "245/6" inside its tile. */
export function scoreText(side: SportsSide): { text: string; size: "s" | "m" | "l" } {
  const text = shortScore(side.score);
  return { text, size: text.length > 5 ? "s" : text.length > 3 ? "m" : "l" };
}

export const finishedText = (game: SportsGame, t: (key: string) => string): string =>
  game.calledOff ? overWord(game, t) : game.detail || t("Final");
