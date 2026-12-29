import type { CSSProperties } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { CALENDAR_SOURCE, calendarEvent } from "@/lib/sports/calendar-sports";
import type { SportsGame, SportsSide } from "@/lib/sports/espn-types";
import type { EsportsMatch } from "@/lib/sports/esports-feeds";
import { isLiveNow } from "@/lib/sports/front-page";
import { hubLeague } from "@/lib/sports/hub-data";
import { sportColors } from "@/lib/sports/known-colors";
import { countdown, duelPaint, seamPush } from "@/lib/sports/match-night";
import { EVENT_GROUPS, eventPlace, isEvent, isUnderWay } from "@/lib/sports/sports-page";
import { apart, paintOf, type TeamPaint } from "@/lib/sports/team-colors";
import { dayOf, daysBetween, gameSpan, isFight } from "@/lib/sports/today-page";
import { localDay } from "@/lib/sports/sports-page";
import { scoreText } from "../page/game-text";
import { isEsports, leagueName, standing, titleOf } from "../today/names";

type Words = ReturnType<typeof useT>;

/** Two sides against each other, or an event with a name of its own. */
export const isDuel = (game: SportsGame): boolean =>
  game.away.name && game.home.name
    ? isEsports(game) || isFight(game) || !isEvent(game)
    : waitsForOpponent(game);

/** One side is known and the other one isn't yet. An event with a name of its own has no sides. */
function waitsForOpponent(game: SportsGame): boolean {
  const known = game.away.name ? game.away : game.home;
  if (!known.name || game.field?.length || known.name === game.context?.name) return false;
  if (isEsports(game) || isFight(game)) return true;
  return !!(known.abbr || known.logo || known.id) && !EVENT_GROUPS.has(hubLeague(game.league)?.group ?? "");
}

const OPEN_SIDE = /^(tb[acd])?$/i;

/** The side as it is told: one that isn't known yet is "To be decided". */
function told(side: SportsSide, t: Words): SportsSide {
  if (!OPEN_SIDE.test(side.name.trim())) return side;
  const name = t("To be decided");
  return { ...side, name, shortName: name, abbr: "", undecided: true };
}

/** Left and right, in the order the rest of the app names them. */
export function sidesOf(game: SportsGame, t: Words): [SportsSide, SportsSide] {
  const [home, away] = [told(game.home, t), told(game.away, t)];
  return isEsports(game) ? [home, away] : [away, home];
}

/** Both sides by name, or the event's own. */
export const nameOf = (game: SportsGame, t: Words): string =>
  titleOf(isDuel(game) ? { ...game, home: told(game.home, t), away: told(game.away, t) } : game, t);

export const scoresOf = (game: SportsGame): [string, string] => {
  const [a, b] = (isEsports(game) ? [game.home, game.away] : [game.away, game.home]).map((side) => scoreText(side).text || "–");
  return [a, b];
};

export function paintsOf(game: SportsGame): [TeamPaint, TeamPaint] {
  if (!isDuel(game)) {
    const [main, deep] = sportColors(game);
    return [paintOf(main), paintOf(apart(deep, main))];
  }
  const { away, home } = duelPaint(game);
  return isEsports(game) ? [home, away] : [away, home];
}

export const paintVars = ([a, b]: readonly [TeamPaint, TeamPaint], push = 0): CSSProperties =>
  ({
    "--a": a.color,
    "--ai": a.ink,
    "--b": b.color,
    // A shade moves away from the text on it, so the text stays as easy to read.
    "--as": a.ink === "#ffffff" ? "#000" : "#fff",
    "--bs": b.ink === "#ffffff" ? "#000" : "#fff",
    "--bi": b.ink,
    "--m": `${50 + push}%`,
  }) as CSSProperties;

/** An event still to come today whose feed gave no time. */
export const isDayOf = (game: SportsGame, now: number): boolean =>
  game.state === "pre" && !game.calledOff && game.dateOnly === localDay(now);

export const pushOf = (game: SportsGame): number => {
  const [a, b] = scoresOf(game);
  return isLiveNow(game) && !isFight(game) ? seamPush(a, b) : 0;
};

export const Halves = () => (
  <>
    <i className="mn-half" data-half="a" aria-hidden="true" />
    <i className="mn-half" data-half="b" aria-hidden="true" />
  </>
);

/** Where a game stands: its stage while it is on, or how long until it starts. */
export function useStand() {
  const t = useT();
  const locale = useUiLanguage();
  return (game: SportsGame, now: number, match?: EsportsMatch): string => {
    if (isLiveNow(game)) {
      if (game.lap) return t("Lap {n}", { n: game.lap });
      // The stage can be called "Final", which beside "Live" reads as the end.
      if (match) return match.bestOf ? t("Best of {count}", { count: match.bestOf }) : match.event.name;
      return game.detail;
    }
    if (isUnderWay(game, now)) {
      const { day, days } = dayOf(game, now);
      return days > 1 ? t("Day {n} of {total}", { n: day, total: days }) : t("Today");
    }
    return standing(game, t) ?? leftWords(game, now, locale);
  };
}

/** What is left as numbers with their words: "1 hr 48 min", "3 days". */
export function leftParts(game: SportsGame, now: number, locale: string) {
  const parts = game.dateOnly
    ? [{ n: Math.max(0, daysBetween(localDay(now), gameSpan(game).start)), unit: "day" as const }]
    : countdown(game.startMs, now);
  return parts.map(({ n, unit }) => {
    const words = new Intl.NumberFormat(locale, {
      style: "unit",
      unit,
      unitDisplay: unit === "day" ? "long" : "short",
    }).formatToParts(n);
    const of = (types: string[]) =>
      words
        .filter((part) => types.includes(part.type))
        .map((part) => part.value)
        .join("");
    return { n: of(["integer", "group"]), word: of(["unit"]).trim(), unit };
  });
}

export function leftWords(game: SportsGame, now: number, locale: string): string {
  const parts = leftParts(game, now, locale);
  const words = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (parts[0].unit === "day")
    return words.format(Math.max(0, daysBetween(localDay(now), gameSpan(game).start)), "day");
  return parts.map(({ n, word }) => `${n} ${word}`).join(" ");
}

/** The name an event goes by, and the line under it. */
export function eventWords(game: SportsGame, t: Words, locale: string): { name: string; line: string } {
  const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
  if (event) return { name: event.city, line: [event.name, event.races].filter(Boolean).join(" · ") };
  return {
    name: titleOf(game, t),
    line: [game.context?.round, eventPlace(game, locale)].filter(Boolean).join(" · "),
  };
}

export const labelFor = (game: SportsGame, t: Words): string =>
  `${t("Open event")}: ${leagueName(game, t)}, ${nameOf(game, t)}`;
