import type { CSSProperties, ReactNode } from "react";
import { useUiLanguage } from "@/lib/i18n";
import { SFX } from "@/lib/sfx";
import { CALENDAR_SOURCE } from "@/lib/sports/calendar-sports";
import { relativeCardStart } from "@/lib/sports/card-context";
import type { SportsGame, SportsSide } from "@/lib/sports/espn-types";
import { formatSportsEventDate } from "@/lib/sports/event-date";
import { isDelayed } from "@/lib/sports/event-status";
import { isLiveNow } from "@/lib/sports/front-page";
import { uncovered } from "@/lib/sports/hide-scores";
import type { EsportsMatch } from "@/lib/sports/esports-feeds";
import { gameKey } from "@/lib/sports/hub-cache";
import { hubLeague } from "@/lib/sports/hub-data";
import {
  eventDays,
  eventPlace,
  isEvent,
  isUnderWay,
  lastDay,
  localDay,
} from "@/lib/sports/sports-page";
import { awayInDays, dayOf, daysBetween, gameSpan, until } from "@/lib/sports/today-page";
import { pairPaint, photoTone } from "@/lib/sports/team-colors";
import { DuelScene, GameScene } from "@/views/sports/page/game-scene";
import { channelOf, clock, scoreText } from "@/views/sports/page/game-text";
import { LiveText } from "@/views/sports/page/live-text";
import { CourseLine } from "@/views/sports/today/course-line";
import { isEsports, leagueName, standing } from "@/views/sports/today/names";
import type { TodayEsports } from "@/views/sports/today/use-today-esports";
import { useSportsArtwork } from "@/views/sports/use-artwork";
import { useBpT } from "../bp-i18n";
import { useBpSportsWatchNow } from "./bp-sports-card";
import { BpSportsMark } from "./bp-sports-mark";
import type { BpSportsSelect } from "./bp-sports-types";
import "./bp-sports-front.css";

const HALF_DAY = 12 * 3_600_000;

/** Long names get smaller letters, so they are never cut. */
const length = (text: string) => ({ "--len": Math.max(text.length, 1) }) as CSSProperties;
/** A match has two sides to show, though it carries the name of its tournament. */
const named = (game: SportsGame) => isEvent(game) && !isEsports(game);
const nameOf = (game: SportsGame) => (named(game) ? game.context!.name : game.home.name);

type Sides = { away: SportsSide; home: SportsSide };

/** The one game on top, as on the desktop page (views/sports/page/big-picture.tsx). */
export function BpSportsBigPicture({
  game,
  now,
  loading,
  unavailable,
  aside,
  matchOf,
  onOpen,
  onCustomize,
  onRetry,
}: {
  game?: SportsGame;
  now: number;
  loading: boolean;
  /** The sources did not answer, so no games does not mean there are none. */
  unavailable: boolean;
  /** What else belongs to this event. */
  aside?: ReactNode;
  matchOf: TodayEsports["matchOf"];
  onOpen: BpSportsSelect;
  onCustomize: () => void;
  onRetry: () => void;
}) {
  const t = useBpT();
  const art = useSportsArtwork(game);
  if (!game)
    return loading ? (
      <div className="bpsp-hero is-empty" role="status">
        <h2>{t("Loading schedules…")}</h2>
      </div>
    ) : (
      <div className="bpsp-hero is-empty">
        <h2>{t(unavailable ? "The scores can't be loaded right now" : "No games to show")}</h2>
        <Pill restoreKey="sports-lead" onPress={unavailable ? onRetry : onCustomize}>
          {t(unavailable ? "Try again" : "Choose your sports")}
        </Pill>
      </div>
    );
  const sides = {
    away: { ...game.away, logo: art.away || game.away.logo },
    home: { ...game.home, logo: art.home || game.home.logo },
  };
  const pair = !isEvent(game) && game.away.name ? pairPaint(game) : null;
  return (
    <div className="bpsp-hero" data-aside={aside ? true : undefined}>
      <div className="bpsp-hero-main">
        {pair ? (
          <Duel
            game={game}
            sides={sides}
            tones={[photoTone(pair.away.color), photoTone(pair.home.color)]}
            now={now}
            onOpen={onOpen}
          />
        ) : (
          <Single
            game={game}
            sides={sides}
            match={matchOf(uncovered(game))}
            now={now}
            onOpen={onOpen}
          />
        )}
      </div>
      {aside}
    </div>
  );
}

function Pill({
  restoreKey,
  onPress,
  children,
}: {
  restoreKey: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-bp-focusable
      data-bp-autofocus="true"
      data-bp-restore-key={restoreKey}
      className="bpsp-pill"
      onClick={() => {
        SFX.click();
        onPress();
      }}
    >
      {children}
    </button>
  );
}

function OpenButton({ game, onOpen }: { game: SportsGame; onOpen: BpSportsSelect }) {
  const t = useBpT();
  const watch = useBpSportsWatchNow();
  const live = isLiveNow(game) && watch;
  const label = live ? "Watch live" : isEvent(game) ? "Open event" : "Open game";
  return (
    <Pill
      restoreKey={`sports-lead:${gameKey(game)}`}
      onPress={() => {
        if (!live || !live(game)) onOpen(game);
      }}
    >
      {t(label)}
    </Pill>
  );
}

/** When it is: the live clock, a start today, or the date. */
function useWhen(game: SportsGame, now: number): ReactNode {
  const t = useBpT();
  const locale = useUiLanguage();
  const soon = game.startMs - now;
  if (isLiveNow(game)) return <LiveText game={game} />;
  if (isDelayed(game)) return t("Delayed");
  return soon > 0 && soon < HALF_DAY && game.dateOnly === undefined
    ? `${clock(game.startMs, locale)} · ${relativeCardStart(game.startMs, locale, now)}`
    : formatSportsEventDate(game.startMs, locale, false, game.dateOnly);
}

function Duel({
  game,
  sides,
  tones,
  now,
  onOpen,
}: {
  game: SportsGame;
  sides: Sides;
  tones: string[];
  now: number;
  onOpen: BpSportsSelect;
}) {
  const t = useBpT();
  const when = useWhen(game, now);
  const league = hubLeague(game.league);
  const scored = game.state !== "pre";
  const half = (side: SportsSide) => {
    const score = scoreText(side);
    const logo = (size: string) => (
      <BpSportsMark
        side={side}
        fallback={league?.logo}
        sport={league?.group}
        size={size}
        tone="bare"
        eager
      />
    );
    return (
      <div className="bpsp-side">
        <div className="bpsp-side-name">
          {scored && logo("8.4vh")}
          <span>
            <strong style={length(side.name)}>{side.name}</strong>
            {side.record && <small>{side.record}</small>}
          </span>
        </div>
        {scored ? (
          <b className="bpsp-score" data-size={score.size}>
            {score.text}
          </b>
        ) : (
          <span className="bpsp-side-logo">{logo("20vh")}</span>
        )}
      </div>
    );
  };
  return (
    <>
      <DuelScene game={game} away={tones[0]} home={tones[1]} priority />
      <div className="bpsp-duel">
        {half(sides.away)}
        {half(sides.home)}
      </div>
      <div className="bpsp-foot">
        <OpenButton game={game} onOpen={onOpen} />
        <span className="bpsp-foot-when">{when}</span>
        <span className="bpsp-foot-where">
          {[leagueName(game, t), channelOf(game)].filter(Boolean).join(" · ")}
        </span>
      </div>
    </>
  );
}

/** An event with a name, or two sides without colors: the picture carries it. */
function Single({
  game,
  sides,
  match,
  now,
  onOpen,
}: {
  game: SportsGame;
  sides: Sides;
  match?: EsportsMatch;
  now: number;
  onOpen: BpSportsSelect;
}) {
  const t = useBpT();
  const locale = useUiLanguage();
  const event = named(game);
  const live = isLiveNow(game);
  const running = isUnderWay(game, now);
  const last = running ? lastDay(game, locale) : "";
  const league = hubLeague(game.league);
  const days = eventDays(game, locale);
  const dated = !live && !running && game.state === "pre";
  const { day, days: total } = dayOf(game, now);
  const away =
    game.dateOnly === undefined
      ? until(game.startMs, now, locale)
      : awayInDays(Math.max(0, daysBetween(localDay(now), gameSpan(game).start)), locale);
  // The number that matters now: the lap, the day of a long event, or the date.
  const number =
    live && game.lap
      ? { over: t("Lap"), big: String(game.lap), under: "" }
      : running
        ? { over: t("Day"), big: String(day), under: total > 1 ? t("of {n}", { n: total }) : "" }
        : dated
          ? { over: days.month, big: days.days, under: standing(game, t) ?? away }
          : null;
  return (
    <>
      <GameScene game={game} priority />
      <span className="bpsp-scrim" aria-hidden />
      <div className="bpsp-event" data-dated={!!number || undefined}>
        <p className="bpsp-event-kind">
          {leagueName(game, t)}
          {(live || last) && (
            <span>{live ? <LiveText game={game} /> : t("On until {day}", { day: last })}</span>
          )}
        </p>
        {event || !game.away.name ? (
          <h2 style={length(nameOf(game))}>{nameOf(game)}</h2>
        ) : (
          <h2 className="bpsp-event-sides">
            {[sides.away, sides.home].map((side, i) => (
              <span key={i}>
                <BpSportsMark
                  side={side}
                  fallback={league?.logo}
                  sport={league?.group}
                  size="1.1em"
                  tone="bare"
                  eager
                />
                <span>{side.name}</span>
                {match && live && !game.scoreCovered && <Maps match={match} at={1 - i} />}
                {game.state !== "pre" && <b>{scoreText(side).text}</b>}
              </span>
            ))}
          </h2>
        )}
        <p className="bpsp-event-place">
          {[
            event && game.source !== CALENDAR_SOURCE && game.away.name
              ? [game.home.name, game.away.name].join(" · ")
              : "",
            match ? [match.event.name, match.event.stage].filter(Boolean).join(", ") : "",
            // This feed counts kills, not maps.
            match && live && match.game === "dota2" ? t("Kills") : "",
            match?.bestOf && match.game !== "dota2"
              ? t("Best of {count}", { count: match.bestOf })
              : "",
            eventPlace(game, locale),
            isDelayed(game)
              ? t("Delayed")
              : dated && game.dateOnly === undefined
                ? clock(game.startMs, locale)
                : "",
            channelOf(game),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <OpenButton game={game} onOpen={onOpen} />
      </div>
      {number && (
        <div className="bpsp-date">
          {!match && <CourseLine game={game} />}
          <time dateTime={dated ? days.dateTime : undefined}>
            <span>{number.over}</span>
            <b data-long={number.big.length > 5 || undefined}>{number.big}</b>
            {number.under && <span>{number.under}</span>}
          </time>
        </div>
      )}
    </>
  );
}

/** How many maps each side has, out of as many as it takes. */
function Maps({ match, at }: { match: EsportsMatch; at: number }) {
  const need = match.bestOf && match.game !== "dota2" ? Math.ceil(match.bestOf / 2) : 0;
  if (!need || need > 5) return null;
  return (
    <span className="bpsp-maps" aria-hidden>
      {Array.from({ length: need }, (_, i) => (
        <i key={i} data-won={i < Number(match.teams[at].score ?? 0) || undefined} />
      ))}
    </span>
  );
}
