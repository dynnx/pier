import type { ReactNode } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { CALENDAR_SOURCE, calendarEvent, calendarEvents } from "@/lib/sports/calendar-sports";
import type { SportsGame } from "@/lib/sports/espn-types";
import type { EsportsMatch, EsportsTeam } from "@/lib/sports/esports-feeds";
import { samePerson } from "@/lib/sports/person-name";
import { followsDriver } from "@/lib/sports/followed-drivers";
import { isLiveNow } from "@/lib/sports/front-page";
import { uncovered } from "@/lib/sports/hide-scores";
import { gameKey } from "@/lib/sports/hub-cache";
import { hubLeague } from "@/lib/sports/hub-data";
import { eventDays, eventPlace, isEvent, isUnderWay } from "@/lib/sports/sports-page";
import { pairPaint, photoTone } from "@/lib/sports/team-colors";
import { awayInDays, dayOf, daysBetween, gameSpan, isFight, until } from "@/lib/sports/today-page";
import { localDay } from "@/lib/sports/sports-page";
import { EventLogo } from "../hub-cards";
import { SportsReminderButton } from "../reminder-button";
import { clock, nickname, scoreText } from "../page/game-text";
import { useLivingArt } from "@/lib/living-color";
import { livingArt } from "../page/big-picture";
import { useSportsArtwork } from "../use-artwork";
import { DuelScene, GameScene } from "../page/game-scene";
import { CourseLine } from "./course-line";
import { leagueName, standing, titleOf } from "./names";
import type { TitleRace } from "./use-title-race";

const TOWER = 10;

/** One event at the top, told the way its sport is told. */
export function LivePanel({
  game,
  match,
  now,
  title,
  hidden,
  drivers,
  schedule,
  active,
  onOpen,
  onWatch,
}: {
  game: SportsGame;
  match?: EsportsMatch;
  now: number;
  title: TitleRace;
  /** The table would give away a result. */
  hidden: boolean;
  drivers: readonly string[];
  /** Everything known, for what else belongs to this event. */
  schedule: SportsGame[];
  active: boolean;
  onOpen: (game: SportsGame) => void;
  onWatch?: (match: EsportsMatch) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const live = isLiveNow(game);
  const under = !live && isUnderWay(game, now);
  const pair = !isEvent(game) && game.away.name && !match ? pairPaint(game) : null;
  const tones = pair ? [photoTone(pair.away.color), photoTone(pair.home.color)] : undefined;
  const art = useSportsArtwork(game);
  const drawn = pair
    ? {
        ...game,
        away: { ...game.away, logo: art.away || game.away.logo },
        home: { ...game.home, logo: art.home || game.home.logo },
      }
    : game;
  useLivingArt(livingArt(game, tones, locale === "ar"), active);
  const channels = (game.broadcasts ?? []).slice(0, 2).join(", ");
  const stream = match?.streams[0];
  const aside = <Aside {...{ game, match, live, under, now, title, hidden, drivers, schedule, onOpen }} />;
  return (
    <article className="sn-panel" data-live={live || under || undefined}>
      <div className="sn-panel-picture">
        {tones ? (
          <DuelScene game={drawn} away={tones[0]} home={tones[1]} priority />
        ) : (
          <GameScene game={game} priority />
        )}
        <button
          type="button"
          className="sn-cover"
          aria-label={`${t("Open event")}: ${titleOf(game, t)}`}
          onClick={() => onOpen(game)}
        />
        <p className="sn-panel-top">
          <span className={live || under ? "sn-live" : undefined}>
            {live ? t("Live") : under ? t("On today") : t("Next up")}
          </span>
          <span>{leagueName(game, t)}</span>
          {match?.event.name && <span>{match.event.name}</span>}
        </p>
        <Middle {...{ game: drawn, match, live, under, now }} />
        <footer className="sn-panel-foot">
          <div>
            <h2>{match && live ? match.event.stage || match.event.name : titleOf(game, t)}</h2>
            <p>{[eventLine(game, t, locale), channels].filter(Boolean).join(" · ")}</p>
          </div>
          <span className="sn-actions">
            {match && stream && live && onWatch && (
              <button type="button" className="sn-main" onClick={() => onWatch(match)}>
                {t("Watch")}
              </button>
            )}
            <button type="button" className={match && stream && live ? undefined : "sn-main"} onClick={() => onOpen(game)}>
              {t(live && !match ? "Where to watch" : "Open event")}
            </button>
            {game.state === "pre" && <SportsReminderButton game={game} />}
          </span>
        </footer>
      </div>
      {aside}
    </article>
  );
}

function eventLine(game: SportsGame, t: ReturnType<typeof useT>, locale: string): string {
  const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
  if (event) return eventPlace(game, locale);
  if (game.context?.venue) return game.context.venue;
  return game.state === "pre" ? clock(game.startMs, locale) : t("Started {time}", { time: clock(game.startMs, locale) });
}

function Middle({
  game,
  match,
  live,
  under,
  now,
}: {
  game: SportsGame;
  match?: EsportsMatch;
  live: boolean;
  under: boolean;
  now: number;
}) {
  const t = useT();
  const locale = useUiLanguage();
  if (live && match) return <Series match={match} covered={game.scoreCovered} />;
  if (live && game.lap)
    return (
      <div className="sn-big">
        <span>
          <small>{t("Lap")}</small>
          <b>{game.lap}</b>
        </span>
        <CourseLine game={game} />
      </div>
    );
  if (live && (!isEvent(game) || isFight(game)) && game.away.name)
    return (
      <div className="sn-duel">
        {[game.away, game.home].map((side, i) => (
          <span key={i}>
            <EventLogo side={side} fallback={hubLeague(game.league)?.logo} sport={hubLeague(game.league)?.group} />
            <strong>{nickname(side)}</strong>
            {!isFight(game) && <b>{scoreText(side).text}</b>}
          </span>
        ))}
        <small>{game.detail}</small>
      </div>
    );
  if (under) {
    const { day, days } = dayOf(game, now);
    return (
      <div className="sn-big">
        <span>
          <small>{t("Day")}</small>
          <b>{day}</b>
          {days > 1 && <i>{t("of {n}", { n: days })}</i>}
        </span>
        <CourseLine game={game} />
      </div>
    );
  }
  const { month, days, dateTime } = eventDays(game, locale);
  return (
    <div className="sn-big">
      <time dateTime={dateTime}>
        <small>{month}</small>
        <b>{days}</b>
        <i>{live ? game.detail : (standing(game, t) ?? awayWords(game, now, locale))}</i>
      </time>
      {!match && <CourseLine game={game} />}
    </div>
  );
}

const awayWords = (game: SportsGame, now: number, locale: string) =>
  game.dateOnly
    ? awayInDays(Math.max(0, daysBetween(localDay(now), gameSpan(game).start)), locale)
    : until(game.startMs, now, locale);

/** A series: who has how many maps, and how many it takes. */
function Series({ match, covered }: { match: EsportsMatch; covered?: boolean }) {
  const t = useT();
  return (
    <div className="sn-series">
      {match.teams.map((team) => (
        <span key={team.id}>
          <strong>{team.name}</strong>
          <Maps team={team} bestOf={match.game === "dota2" ? undefined : match.bestOf} covered={covered} />
          <b>{covered ? "•" : (team.score ?? "–")}</b>
        </span>
      ))}
      {match.game === "dota2" ? (
        // This feed counts kills, not maps.
        <small>{t("Kills")}</small>
      ) : (
        match.bestOf && <small>{t("Best of {count}", { count: match.bestOf })}</small>
      )}
    </div>
  );
}

export function Maps({ team, bestOf, covered }: { team: EsportsTeam; bestOf?: number; covered?: boolean }) {
  const need = bestOf ? Math.ceil(bestOf / 2) : 0;
  if (!need || need > 5 || covered) return null;
  return (
    <span className="sn-maps" aria-hidden="true">
      {Array.from({ length: need }, (_, i) => (
        <i key={i} data-won={i < Number(team.score ?? 0) || undefined} />
      ))}
    </span>
  );
}

function Aside({
  game,
  match,
  live,
  under,
  now,
  title,
  hidden,
  drivers,
  schedule,
  onOpen,
}: {
  game: SportsGame;
  match?: EsportsMatch;
  live: boolean;
  under: boolean;
  now: number;
  title: TitleRace;
  /** The table would give away a result. */
  hidden: boolean;
  drivers: readonly string[];
  schedule: SportsGame[];
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  if (live && game.field?.length) {
    const teamOf = (name: string) =>
      game.league === "F1" ? title.rows.find((row) => samePerson(row.name, name))?.team : undefined;
    const shown = game.field.slice(0, TOWER);
    const mine = game.field
      .map((side, i) => ({ side, i }))
      .filter(({ side, i }) => i >= TOWER && followsDriver(drivers, side.name))
      .slice(0, 2);
    const rows = [...shown.slice(0, TOWER - mine.length).map((side, i) => ({ side, i })), ...mine];
    return (
      <AsideList title={t("Running order")}>
        {rows.map(({ side, i }) => (
          <li key={side.id || side.name} className="sn-order" data-mine={followsDriver(drivers, side.name) || undefined}>
            <b>{i + 1}</b>
            <strong>{side.name}</strong>
            <span>{teamOf(side.name)}</span>
          </li>
        ))}
      </AsideList>
    );
  }
  if (live && uncovered(game).field?.length && !match)
    return (
      <AsideList title={t("Running order")}>
        <li className="sn-quiet">{t("Order hidden")}</li>
      </AsideList>
    );
  if (!live && !under && game.league === "F1" && title.rows.length && !hidden)
    return (
      <AsideList title={t("{year} standings", { year: title.year ?? "" })}>
        {title.rows.slice(0, TOWER).map((row) => (
          <li key={row.id} className="sn-order" data-mine={followsDriver(drivers, row.name) || undefined}>
            <b>{row.place}</b>
            <strong>{row.name}</strong>
            <span>{row.points}</span>
          </li>
        ))}
      </AsideList>
    );
  const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
  if (event) {
    const season = calendarEvents(event.discipline).filter(
      (item) => item.id !== event.id && item.start > event.start && item.junior === event.junior,
    );
    const races = event.races.split(/,\s*/).filter(Boolean);
    return (
      <AsideList title={races.length ? t("On the programme") : t("Later this season")}>
        {races.map((race) => (
          <li key={race} className="sn-plain">
            <strong>{race[0].toUpperCase() + race.slice(1)}</strong>
          </li>
        ))}
        {races.length > 0 && season.length > 0 && <li className="sn-aside-head">{t("Later this season")}</li>}
        {season.slice(0, races.length ? 6 - races.length : 7).map((item) => (
          <li key={item.id} className="sn-plain">
            <strong>{item.city}</strong>
            <span>
              {new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" }).formatRange(
                new Date(`${item.start}T12:00Z`),
                new Date(`${item.end}T12:00Z`),
              )}
            </span>
          </li>
        ))}
      </AsideList>
    );
  }
  const same = schedule
    .filter((item) => item.league === game.league && gameKey(item) !== gameKey(game) && item.state === "pre")
    .sort((a, b) => a.startMs - b.startMs)
    .slice(0, 6);
  if (!same.length) return null;
  return (
    <AsideList title={t("Also coming up")}>
      {same.map((item) => (
        <li key={gameKey(item)} className="sn-plain">
          <button type="button" onClick={() => onOpen(item)}>
            <strong>{titleOf(item, t)}</strong>
            <span>
              {!item.dateOnly && localDay(item.startMs) === localDay(now)
                ? clock(item.startMs, locale)
                : new Date(item.startMs).toLocaleDateString(locale, { month: "short", day: "numeric" })}
            </span>
          </button>
        </li>
      ))}
    </AsideList>
  );
}

function AsideList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="sn-aside">
      <h3>{title}</h3>
      <ul>{children}</ul>
    </div>
  );
}
