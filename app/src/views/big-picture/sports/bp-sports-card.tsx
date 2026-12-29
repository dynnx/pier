import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { useUiLanguage } from "@/lib/i18n/store";
import { SFX } from "@/lib/sfx";
import { CALENDAR_SOURCE } from "@/lib/sports/calendar-sports";
import { relativeCardStart } from "@/lib/sports/card-context";
import type { SportsGame, SportsSide } from "@/lib/sports/espn-types";
import { isDelayed, overWord } from "@/lib/sports/event-status";
import { isLiveNow } from "@/lib/sports/front-page";
import { gameKey } from "@/lib/sports/hub-cache";
import { hubLeague } from "@/lib/sports/hub-data";
import { eventDays, eventPlace, isEvent, leaders } from "@/lib/sports/sports-page";
import { pairPaint, photoTone } from "@/lib/sports/team-colors";
import { CircuitOutline, DuelScene, GameScene, paintStyle } from "@/views/sports/page/game-scene";
import { channelOf, clock, nickname, scoreText } from "@/views/sports/page/game-text";
import { LiveText } from "@/views/sports/page/live-text";
import { isEsports, leagueName, titleOf } from "@/views/sports/today/names";
import { useBpT } from "../bp-i18n";
import { BpSportsMark } from "./bp-sports-mark";
import type { BpSportsSelect } from "./bp-sports-types";
import "./bp-sports-front.css";

const SOON_MS = 90 * 60_000;

/** Sports whose order is the score. */
const RACES = new Set(["motorsport", "golf"]);

type BpSportsWatch = ((game: SportsGame) => boolean) | null;

const WatchContext = createContext<BpSportsWatch>(null);

export function BpSportsWatchProvider({
  watch,
  children,
}: {
  watch: BpSportsWatch;
  children: ReactNode;
}) {
  return <WatchContext.Provider value={watch}>{children}</WatchContext.Provider>;
}

export function useBpSportsWatchNow(): BpSportsWatch {
  return useContext(WatchContext);
}

/** A game as a picture: the score in both teams' colors, or the date of one still to come. */
export function BpSportsCard({
  game,
  onSelect,
  autofocus,
  onFocusGame,
}: {
  game: SportsGame;
  onSelect: BpSportsSelect;
  autofocus?: boolean;
  onFocusGame?: (game: SportsGame) => void;
}) {
  const t = useBpT();
  const locale = useUiLanguage();
  const watch = useContext(WatchContext);
  const started = game.state !== "pre";
  const pair = !isEvent(game) && !isEsports(game) && game.away.name ? pairPaint(game) : null;
  const league = leagueName(game, t);
  const channel = channelOf(game);
  const soon = game.startMs - Date.now();
  const when =
    game.savedAt !== undefined ? (
      t("Saved")
    ) : isLiveNow(game) ? (
      <LiveText game={game} />
    ) : game.state === "post" ? (
      overWord(game, t)
    ) : isDelayed(game) ? (
      t("Delayed")
    ) : game.dateOnly !== undefined ? (
      ""
    ) : soon > 0 && soon < SOON_MS ? (
      relativeCardStart(game.startMs, locale)
    ) : (
      clock(game.startMs, locale)
    );
  const place =
    game.source === CALENDAR_SOURCE
      ? eventPlace(game, locale)
      : [when, channel].filter(Boolean).join(" · ");
  return (
    <div className="bpsp-cell">
      <button
        type="button"
        data-bp-focusable
        data-bp-tile="wide"
        data-bp-autofocus={autofocus ? "true" : undefined}
        data-bp-restore-key={`sports:${gameKey(game)}`}
        onFocus={() => onFocusGame?.(game)}
        onClick={() => {
          SFX.click();
          if (game.state === "in" && watch?.(game)) return;
          onSelect(game);
        }}
        aria-label={`${t("Match center")} · ${league} · ${titleOf(game, t)}`}
        className={started ? "bpsp-frame" : "bpsp-frame bpsp-tall"}
      >
        {!started ? (
          <Coming game={game} pair={pair} />
        ) : pair ? (
          <Split game={game} pair={pair} />
        ) : (
          <>
            <GameScene game={game} />
            <span className="bpsp-picture-text">
              <PictureText game={game} />
            </span>
          </>
        )}
      </button>
      {started ? (
        <span className="bpsp-meta">
          <span className="bpsp-when">{when}</span>
          <span>{[league, channel].filter(Boolean).join(" · ")}</span>
        </span>
      ) : (
        <>
          <strong className="bpsp-title">{league}</strong>
          <span className="bpsp-meta">
            <span dir="auto">{titleOf(game, t)}</span>
            {place && <span>{place}</span>}
          </span>
        </>
      )}
    </div>
  );
}

type Pair = NonNullable<ReturnType<typeof pairPaint>>;

function Logo({ game, side, size }: { game: SportsGame; side: SportsSide; size: string }) {
  const league = hubLeague(game.league);
  return (
    <BpSportsMark
      side={side}
      fallback={league?.logo}
      sport={league?.group}
      size={size}
      tone="bare"
    />
  );
}

function Split({ game, pair }: { game: SportsGame; pair: Pair }) {
  const half = (side: SportsSide, paint: Pair["home"]) => {
    const score = scoreText(side);
    return (
      <span className="bpsp-half" style={paintStyle(paint)}>
        <span className="bpsp-half-name">
          <Logo game={game} side={side} size="1.35em" />
          <strong style={{ "--len": Math.max(nickname(side).length, 1) } as CSSProperties}>
            {nickname(side)}
          </strong>
        </span>
        <b data-size={score.size}>{score.text}</b>
      </span>
    );
  };
  return (
    <span className="bpsp-split">
      {half(game.away, pair.away)}
      {half(game.home, pair.home)}
    </span>
  );
}

function Coming({ game, pair }: { game: SportsGame; pair: Pair | null }) {
  const locale = useUiLanguage();
  const days = eventDays(game, locale);
  return (
    <>
      {pair ? (
        <DuelScene
          game={game}
          away={photoTone(pair.away.color)}
          home={photoTone(pair.home.color)}
        />
      ) : (
        <GameScene game={game} />
      )}
      <span className="bpsp-shade" aria-hidden />
      <CircuitOutline game={game} />
      {pair && (
        <span className="bpsp-logos" aria-hidden>
          <Logo game={game} side={game.away} size="5.4vh" />
          <Logo game={game} side={game.home} size="5.4vh" />
        </span>
      )}
      <time className="bpsp-card-date" dateTime={days.dateTime}>
        <small>{days.month}</small>
        <b data-long={days.days.length > 5 || undefined}>{days.days}</b>
      </time>
    </>
  );
}

function PictureText({ game }: { game: SportsGame }) {
  const t = useBpT();
  const group = hubLeague(game.league)?.group ?? "";
  const [first, second, third] = leaders(game);
  if (RACES.has(group) && game.scoreCovered) return <strong>{t("Order hidden")}</strong>;
  if (RACES.has(group) && first && isLiveNow(game))
    return (
      <>
        <strong>{t("{name} leads", { name: first })}</strong>
        {second && third && <small>{t("{second} second, {third} third", { second, third })}</small>}
      </>
    );
  if (!game.away.name || group === "combat" || group === "boxing")
    return (
      <>
        <strong>{game.context?.name || game.home.name}</strong>
        {game.away.name && <small>{`${game.home.name} · ${game.away.name}`}</small>}
      </>
    );
  return (
    <>
      {[game.away, game.home].map((side, i) => (
        <span className="bpsp-picture-side" key={i}>
          <strong>{side.name}</strong>
          <b>{scoreText(side).text}</b>
        </span>
      ))}
    </>
  );
}
