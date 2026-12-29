import { useState, type ReactNode } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { CALENDAR_SOURCE, calendarEvent } from "@/lib/sports/calendar-sports";
import type { SportsGame } from "@/lib/sports/espn-types";
import type { EsportsMatch } from "@/lib/sports/esports-feeds";
import { isLiveNow } from "@/lib/sports/front-page";
import { gameKey } from "@/lib/sports/hub-cache";
import { eventPlace, isEvent, localDay } from "@/lib/sports/sports-page";
import { awayInDays, dayOf, daysBetween, gameSpan, until } from "@/lib/sports/today-page";
import { nickname, scoreText } from "../page/game-text";
import { CourseLine } from "./course-line";
import { leagueName, shortLeague, standing, titleOf } from "./names";
import { Maps } from "./live-panel";

/** The events beside the big one, one line each, with the number that matters in that sport. */
export function SideList({
  title,
  games,
  limit,
  matchOf,
  now,
  onOpen,
}: {
  title: string;
  games: SportsGame[];
  limit: number;
  matchOf: (game: SportsGame) => EsportsMatch | undefined;
  now: number;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  if (!games.length) return null;
  return (
    <section className="sn-side" data-all={all || undefined}>
      <header>
        <h2>{title}</h2>
        {games.length > limit && (
          <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t("Show less") : t("Show all {n}", { n: games.length })}
          </button>
        )}
      </header>
      <ul>
        {games.slice(0, all ? undefined : limit).map((game) => (
          <li key={gameKey(game)}>
            <GameLine game={game} match={matchOf(game)} now={now} onOpen={() => onOpen(game)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One game on one line: its sport as a drawing, who plays, and the number that matters. */
export function GameLine({
  game,
  match,
  now,
  onOpen,
}: {
  game: SportsGame;
  match?: EsportsMatch;
  now: number;
  onOpen: () => void;
}) {
  return (
    <button type="button" className="sn-line" onClick={onOpen}>
      <CourseLine game={game} />
      <Line game={game} match={match} now={now} />
    </button>
  );
}

function Line({ game, match, now }: { game: SportsGame; match?: EsportsMatch; now: number }) {
  const t = useT();
  const locale = useUiLanguage();
  const live = isLiveNow(game);
  const sides = live && (match || (!isEvent(game) && !!game.away.name));
  if (sides)
    return (
      <>
        <span className="sn-line-sides">
          {(match ? match.teams : [game.away, game.home]).map((side, i) => (
            <span key={i}>
              <strong>{match ? side.name : nickname(side as SportsGame["home"])}</strong>
              {match && <Maps team={match.teams[i]} bestOf={match.game === "dota2" ? undefined : match.bestOf} covered={game.scoreCovered} />}
              <b>
                {game.scoreCovered
                  ? "•"
                  : match
                    ? (match.teams[i].score ?? "–")
                    : scoreText(side as SportsGame["home"]).text}
              </b>
            </span>
          ))}
        </span>
        <small>
          <span>{shortLeague(game, t)}{match?.game === "dota2" && ` · ${t("Kills")}`}</span>
          <span>{match ? match.event.name : game.detail}</span>
        </small>
      </>
    );
  const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
  const under = !!event && gameSpan(game).start <= localDay(now);
  return (
    <>
      <span className="sn-line-name">
        <strong>{event ? `${leagueName(game, t)}, ${event.name}` : titleOf(game, t)}</strong>
        <small>
          {(event ? [eventPlace(game, locale), event.races] : [leagueName(game, t), game.context?.venue])
            .filter(Boolean)
            .join(" · ")}
        </small>
      </span>
      <span className="sn-line-when">
        {live ? (
          game.lap ? (
            t("Lap {n}", { n: game.lap })
          ) : (
            game.detail || t("Live")
          )
        ) : under ? (
          <DayMarks {...dayOf(game, now)} />
        ) : standing(game, t) ? (
          standing(game, t)
        ) : game.dateOnly ? (
          awayInDays(daysBetween(localDay(now), gameSpan(game).start), locale)
        ) : (
          until(game.startMs, now, locale)
        )}
      </span>
    </>
  );
}

function DayMarks({ day, days }: { day: number; days: number }): ReactNode {
  const t = useT();
  if (days === 1) return t("Today");
  return (
    <span className="sn-days">
      <span>{t("Day {n} of {total}", { n: day, total: days })}</span>
      {days <= 10 && (
        <span aria-hidden="true">
          {Array.from({ length: days }, (_, i) => (
            <i key={i} data-on={i + 1 === day ? "now" : i + 1 < day ? "past" : undefined} />
          ))}
        </span>
      )}
    </span>
  );
}
