import { useState } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { CALENDAR_SOURCE } from "@/lib/sports/calendar-sports";
import type { SportsGame } from "@/lib/sports/espn-types";
import { gameKey } from "@/lib/sports/hub-cache";
import { hubLeague } from "@/lib/sports/hub-data";
import { eventDays, eventPlace, isEvent } from "@/lib/sports/sports-page";
import { pairPaint, photoTone } from "@/lib/sports/team-colors";
import { EventLogo } from "../hub-cards";
import { channelOf, clock, gameTitle, leagueName } from "./game-text";
import { CircuitOutline, DuelScene, GameScene } from "./game-scene";
import { SectionHead } from "./section-head";

/** The next events as pictures with their dates, always in date order. */
export function ComingUp({
  games,
  limit,
  onOpen,
}: {
  games: SportsGame[];
  limit: number;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  if (!games.length) return null;
  const more = !all && games.length > limit;
  return (
    <section className="spg-section">
      <SectionHead
        title={t("Coming up")}
        action={more ? t("Show all {n}", { n: games.length }) : undefined}
        onAction={() => setAll(true)}
      />
      <ul className="spg-cards">
        {(more ? games.slice(0, limit) : games).map((game) => (
          <li key={gameKey(game)}>
            <ComingCard game={game} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ComingCard({ game, onOpen }: { game: SportsGame; onOpen: (game: SportsGame) => void }) {
  const t = useT();
  const locale = useUiLanguage();
  const league = hubLeague(game.league);
  const pair = !isEvent(game) && game.away.name ? pairPaint(game) : null;
  const days = eventDays(game, locale);
  const where =
    game.source === CALENDAR_SOURCE
      ? eventPlace(game, locale)
      : [game.dateOnly === undefined && clock(game.startMs, locale), channelOf(game)]
          .filter(Boolean)
          .join(" · ");
  return (
    <button type="button" className="spg-tile spg-coming" onClick={() => onOpen(game)}>
      <span className="spg-frame spg-picture">
        {pair ? (
          <DuelScene
            game={game}
            away={photoTone(pair.away.color)}
            home={photoTone(pair.home.color)}
          />
        ) : (
          <GameScene game={game} />
        )}
        <span className="spg-coming-shade" aria-hidden="true" />
        <CircuitOutline game={game} />
        {pair && (
          <span className="spg-coming-logos" aria-hidden="true">
            <EventLogo side={game.away} fallback={league?.logo} sport={league?.group} />
            <EventLogo side={game.home} fallback={league?.logo} sport={league?.group} />
          </span>
        )}
        <time className="spg-coming-date" dateTime={days.dateTime}>
          <small>{days.month}</small>
          <b data-long={days.days.length > 5 || undefined}>{days.days}</b>
        </time>
      </span>
      <strong className="spg-tile-title">{leagueName(game, t)}</strong>
      <span className="spg-meta">
        <span>{gameTitle(game, t)}</span>
        {where && <span>{where}</span>}
      </span>
    </button>
  );
}
