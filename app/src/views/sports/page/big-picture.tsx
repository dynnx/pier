import type { CSSProperties, ReactNode } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { relativeCardStart } from "@/lib/sports/card-context";
import { CALENDAR_SOURCE } from "@/lib/sports/calendar-sports";
import type { SportsGame, SportsSide } from "@/lib/sports/espn-types";
import { isDelayed } from "@/lib/sports/event-status";
import { formatSportsEventDate } from "@/lib/sports/event-date";
import { isLiveNow } from "@/lib/sports/front-page";
import { hubLeague } from "@/lib/sports/hub-data";
import { rinkArt } from "@/lib/sports/rink-art";
import { snowArt } from "@/lib/sports/snow-art";
import { eventDays, eventPlace, isEvent, isUnderWay, lastDay } from "@/lib/sports/sports-page";
import { pairPaint, photoTone } from "@/lib/sports/team-colors";
import { colorsAsArt, useLivingArt } from "@/lib/living-color";
import { EventLogo } from "../hub-cards";
import { TeamProfileLink, teamIdentity } from "../team-profile-link";
import { sceneryPhoto } from "../sports-hero-scenery";
import { useSportsArtwork } from "../use-artwork";
import { channelOf, clock, leagueName, scoreText } from "./game-text";
import { DuelScene, GameScene } from "./game-scene";
import { LiveText } from "./live-text";

const HALF_DAY = 12 * 3_600_000;

/** What the page lends to the blend behind it: each team's color on its own side, or the picture. */
export function livingArt(
  game: SportsGame | undefined,
  tones: string[] | undefined,
  rtl: boolean,
): string | undefined {
  if (!game) return;
  if (tones) {
    const [left, right] = rtl ? [tones[1], tones[0]] : tones;
    return colorsAsArt(left, right, right, left);
  }
  const rink = rinkArt(game);
  if (rink) return colorsAsArt("#7fa9c4", "#9fb9c9", rink.boards, rink.boards);
  return (
    game.artwork ??
    game.poster ??
    snowArt(game) ??
    sceneryPhoto(hubLeague(game.league)?.group, game.league).src
  );
}

export function BigPicture({
  game,
  now,
  loading,
  unavailable = false,
  active,
  onOpen,
  onCustomize,
  onRetry,
}: {
  game?: SportsGame;
  now: number;
  loading: boolean;
  /** The sources did not answer, so no games does not mean there are none. */
  unavailable?: boolean;
  /** In front, so the page may take on this game's colors. */
  active: boolean;
  onOpen: (game: SportsGame) => void;
  onCustomize: () => void;
  onRetry?: () => void;
}) {
  const t = useT();
  const art = useSportsArtwork(game);
  const event = !!game && isEvent(game);
  const pair = game && !event && game.away.name ? pairPaint(game) : null;
  const tones = pair ? [photoTone(pair.away.color), photoTone(pair.home.color)] : undefined;
  const rtl = useUiLanguage() === "ar";
  useLivingArt(livingArt(game, tones, rtl), active);
  if (!game)
    return loading ? (
      <section className="spg-hero is-loading" role="status" aria-label={t("Loading schedules…")} />
    ) : (
      <section className="spg-hero is-empty">
        <h2>{t(unavailable ? "The scores can't be loaded right now" : "No games to show")}</h2>
        <button
          type="button"
          className="sh-button primary"
          onClick={unavailable ? onRetry : onCustomize}
        >
          {t(unavailable ? "Try again" : "Choose your sports")}
        </button>
      </section>
    );
  const sides = {
    away: { ...game.away, logo: art.away || game.away.logo },
    home: { ...game.home, logo: art.home || game.home.logo },
  };
  return (
    <section className="spg-hero" aria-label={t("Featured event")}>
      {pair && tones ? (
        <Duel game={game} sides={sides} tones={tones} now={now} onOpen={onOpen} />
      ) : (
        <Single game={game} sides={sides} event={event} now={now} onOpen={onOpen} />
      )}
    </section>
  );
}

type Sides = { away: SportsSide; home: SportsSide };

/** When it is: the live clock, a start today, or the date. */
function useWhen(game: SportsGame, now: number): ReactNode {
  const t = useT();
  const locale = useUiLanguage();
  const soon = game.startMs - now;
  if (isLiveNow(game)) return <LiveText game={game} />;
  if (isDelayed(game)) return t("Delayed");
  return soon > 0 && soon < HALF_DAY && game.dateOnly === undefined
    ? `${clock(game.startMs, locale)} · ${relativeCardStart(game.startMs, locale, now)}`
    : formatSportsEventDate(game.startMs, locale, false, game.dateOnly);
}

function OpenButton({ game, onOpen }: { game: SportsGame; onOpen: (game: SportsGame) => void }) {
  const t = useT();
  return (
    <button type="button" className="sh-button primary" onClick={() => onOpen(game)}>
      {t(isEvent(game) ? "Open event" : "Open game")}
    </button>
  );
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
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const when = useWhen(game, now);
  const league = hubLeague(game.league);
  const scored = game.state !== "pre";
  const half = (side: SportsSide) => {
    const score = scoreText(side);
    const logo = <EventLogo side={side} fallback={league?.logo} sport={league?.group} large />;
    return (
      <div className="spg-side">
        <TeamProfileLink team={teamIdentity(game, side)} className="spg-side-name">
          {scored && logo}
          <span>
            <strong style={length(side.name)}>{side.name}</strong>
            {side.record && <small>{side.record}</small>}
          </span>
        </TeamProfileLink>
        {scored ? (
          <b className="spg-score" data-size={score.size}>
            {score.text}
          </b>
        ) : (
          <span className="spg-side-logo">{logo}</span>
        )}
      </div>
    );
  };
  return (
    <>
      <DuelScene game={game} away={tones[0]} home={tones[1]} priority />
      <div className="spg-duel">
        {half(sides.away)}
        {half(sides.home)}
      </div>
      <div className="spg-foot">
        <OpenButton game={game} onOpen={onOpen} />
        <span className="spg-foot-when">{when}</span>
        <span className="spg-foot-where">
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
  event,
  now,
  onOpen,
}: {
  game: SportsGame;
  sides: Sides;
  event: boolean;
  now: number;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const when = useWhen(game, now);
  const live = isLiveNow(game);
  const running = isUnderWay(game, now);
  const place = eventPlace(game, locale);
  const league = hubLeague(game.league);
  const scored = game.state !== "pre";
  const days = eventDays(game, locale);
  const until = running && lastDay(game, locale);
  const timed = game.dateOnly === undefined;
  const dated = !live && !running && game.state === "pre";
  return (
    <>
      <GameScene game={game} priority />
      <span className="spg-scrim" aria-hidden="true" />
      <div className="spg-event">
        <p className="spg-event-kind">
          {leagueName(game, t)}
          {(live || until) && (
            <span>
              {live ? <LiveText game={game} /> : t("On until {day}", { day: until || "" })}
            </span>
          )}
        </p>
        {event || !game.away.name ? (
          <h2 style={length(gameName(game))}>{gameName(game)}</h2>
        ) : (
          <h2 className="spg-event-sides">
            {[sides.away, sides.home].map((side, i) => (
              <span key={i}>
                <EventLogo side={side} fallback={league?.logo} sport={league?.group} large />
                <TeamProfileLink team={teamIdentity(game, side)}>{side.name}</TeamProfileLink>
                {scored && <b>{scoreText(side).text}</b>}
              </span>
            ))}
          </h2>
        )}
        <p className="spg-event-place">
          {[
            event && game.source !== CALENDAR_SOURCE && game.away.name
              ? [game.home.name, game.away.name].join(" · ")
              : "",
            place,
            timed && dated && !isDelayed(game) ? clock(game.startMs, locale) : "",
            channelOf(game),
          ]
            .filter(Boolean)
            .join(" · ")}
          {dated && <span className="spg-event-date">{when}</span>}
        </p>
        <OpenButton game={game} onOpen={onOpen} />
      </div>
      {dated && (
        <time className="spg-date" dateTime={days.dateTime}>
          <span>{days.month}</span>
          <b data-long={days.days.length > 5 || undefined}>{days.days}</b>
        </time>
      )}
    </>
  );
}

/** Long names get smaller letters, so they are never cut. */
const length = (text: string) => ({ "--len": Math.max(text.length, 1) }) as CSSProperties;
const gameName = (game: SportsGame) => (isEvent(game) ? game.context!.name : game.home.name);
