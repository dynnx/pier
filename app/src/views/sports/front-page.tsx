import { useEffect, useState, type ReactNode } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { leagueSportIcon } from "@/lib/sports/calendar-sports";
import { getLeagueLabel, type SportsGame, type SportsSide } from "@/lib/sports/espn";
import { formatSportsEventDate } from "@/lib/sports/event-date";
import { isLiveNow, shortScore } from "@/lib/sports/front-page";
import { gameKey } from "@/lib/sports/hub-cache";
import { hubLeague } from "@/lib/sports/hub-data";
import { isEvent } from "@/lib/sports/sports-page";
import { EventLogo } from "./hub-cards";
import "./front-page.css";

type Open = (game: SportsGame) => void;

function leagueName(game: SportsGame): string {
  const league = hubLeague(game.league);
  return league ? getLeagueLabel(league) : game.league;
}

/** A draw, or a covered score, dims nobody. */
function lost(game: SportsGame, other: SportsSide): boolean {
  return game.state === "post" && other.winner;
}

/** The current time, moving while the page is in front. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** One game on one line. `when` is the text in the time column. */
export function GameLine({
  game,
  when,
  onOpen,
  label,
  children,
}: {
  game: SportsGame;
  when: ReactNode;
  onOpen: Open;
  label?: string;
  /** Replaces the league and channel at the end. */
  children?: ReactNode;
}) {
  const t = useT();
  const league = hubLeague(game.league);
  const scored = game.state !== "pre";
  const channel = game.state === "post" ? undefined : game.broadcasts?.[0];
  const side = (value: SportsSide, other: SportsSide) => (
    <span className="sfp-side" data-behind={lost(game, other) || undefined}>
      <EventLogo side={value} fallback={league?.logo} sport={league?.group} />
      <strong>
        {value.rank && <small>{value.rank}</small>}
        {value.name}
      </strong>
    </span>
  );
  return (
    <li>
      <button type="button" className="sfp-game" aria-label={label} onClick={() => onOpen(game)}>
        <span className="sfp-when">{when}</span>
        {isEvent(game) ? (
          <span className="sfp-side sfp-event">
            <EventLogo
              side={{ ...game.home, logo: league?.logo ?? "" }}
              fallback={league?.logo}
              sport={leagueSportIcon(league)}
            />
            <strong>{game.context!.name}</strong>
          </span>
        ) : (
          <>
            {side(game.away, game.home)}
            <span className="sfp-score" data-live={isLiveNow(game) || undefined}>
              {scored ? (
                <>
                  <b>{shortScore(game.away.score)}</b>
                  <i aria-hidden="true">–</i>
                  <b>{shortScore(game.home.score)}</b>
                </>
              ) : (
                <span>{t("at")}</span>
              )}
            </span>
            {side(game.home, game.away)}
          </>
        )}
        <span className="sfp-meta">
          {children ?? [leagueName(game), channel].filter(Boolean).join(" · ")}
        </span>
      </button>
    </li>
  );
}

/** A quiet list of games under one heading, short until asked. */
export function GameList({
  title,
  games,
  onOpen,
  limit = 5,
  labelFor,
  metaFor,
}: {
  title: string;
  games: SportsGame[];
  onOpen: Open;
  limit?: number;
  labelFor?: (game: SportsGame) => string;
  metaFor?: (game: SportsGame) => ReactNode;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const [all, setAll] = useState(false);
  if (!games.length) return null;
  const unique = [...new Map(games.map((game) => [gameKey(game), game])).values()].slice(0, 36);
  const shown = all || unique.length <= limit + 1 ? unique : unique.slice(0, limit);
  return (
    <section className="sfp-section">
      <SectionHead title={title} />
      <ul className="sfp-list">
        {shown.map((game) => (
          <GameLine
            key={gameKey(game)}
            game={game}
            onOpen={onOpen}
            label={labelFor?.(game)}
            when={
              isLiveNow(game) ? (
                <LiveText game={game} />
              ) : (
                formatSportsEventDate(game.startMs, locale, true, game.dateOnly)
              )
            }
          >
            {metaFor?.(game)}
          </GameLine>
        ))}
      </ul>
      {shown.length < unique.length && (
        <button type="button" className="sfp-more" onClick={() => setAll(true)}>
          {t("Show all {n}", { n: unique.length })}
        </button>
      )}
    </section>
  );
}

function SectionHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="sfp-head">
      <h2>{title}</h2>
      {children}
    </header>
  );
}

function LiveText({ game }: { game: SportsGame }) {
  const t = useT();
  return (
    <span className="sfp-live">
      <span className="sr-only">{t("Live")} </span>
      {game.detail || t("Live")}
    </span>
  );
}
