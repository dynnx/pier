import { useEffect, useMemo, useState } from "react";
import { useUiLanguage } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import type { SportsGame } from "@/lib/sports/espn-types";
import { isLiveNow, shortScore } from "@/lib/sports/front-page";
import { gameKey } from "@/lib/sports/hub-cache";
import { dayStamp } from "@/lib/sports/hub-data";
import { stripGames } from "@/lib/sports/score-strip";
import { useBpT } from "../bp-i18n";
import { stripPage } from "./bp-sports-followed";
import { useBpFollowedGames, useBpSportsAllowed } from "./use-bp-followed-games";

const PAGE = 2;
const TURN_MS = 10_000;

/**
 * Scores beside the key hints, on every page. It is drawn only: the remote never lands on it, so
 * no page's arrows change. Off by default, and nothing is asked for while it is off.
 */
export function BpScoreStrip({ hidden, menuLeft }: { hidden: boolean; menuLeft: boolean }) {
  const { settings } = useSettings();
  const allowed = useBpSportsAllowed();
  return settings.sportsScoreStrip && allowed && !hidden ? <Scores menuLeft={menuLeft} /> : null;
}

function Scores({ menuLeft }: { menuLeft: boolean }) {
  const t = useBpT();
  const locale = useUiLanguage();
  const [turn, setTurn] = useState(0);
  const [today, setToday] = useState(() => dayStamp(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTurn((n) => n + 1);
      setToday(dayStamp(new Date()));
    }, TURN_MS);
    return () => window.clearInterval(timer);
  }, []);
  const { board, teams } = useBpFollowedGames(today, "day", true);
  const games = useMemo(() => stripGames(board.games, teams, Date.now()), [board.games, teams]);
  if (games.length === 0) return null;

  const when = (game: SportsGame) => {
    if (isLiveNow(game)) return game.detail || t("Live");
    if (game.state !== "pre") return game.detail || t("Final");
    if (game.dateOnly !== undefined) return t("Time TBA");
    return new Date(game.startMs).toLocaleTimeString(locale, {
      hour: "numeric",
      minute: "2-digit",
    });
  };
  return (
    <>
      {/* Pages keep this height free for the hints, but rows run on below it. Under the strip
          they are covered, so no score ever stands on a title or a card. */}
      <span
        aria-hidden
        data-bp-score-band
        className={`absolute inset-y-0 end-0 bg-[var(--bp-void)] ${
          menuLeft ? "start-[var(--bp-rail-w)]" : "start-0"
        }`}
      />
      <ul
        // A game that does not fit beside the hints wraps out of sight rather than being cut.
        data-bp-score-strip
        aria-label={t("Scores")}
        className={`relative me-[clamp(18px,1.9vw,38px)] flex h-[2.1em] min-w-0 flex-wrap items-center gap-x-[clamp(18px,1.9vw,38px)] overflow-hidden text-[clamp(13.4px,1.6vh,19px)] font-medium text-ink ${
          menuLeft ? "ms-[var(--bp-rail-w)]" : ""
        }`}
      >
        {stripPage(games, PAGE, turn).map((game) => (
          <li
            key={gameKey(game)}
            className="flex h-[2.1em] shrink-0 items-center gap-[0.75em] whitespace-nowrap"
          >
            {[game.away, game.home].map((side, i) => (
              <span key={i} className="flex items-center gap-[0.4em]">
                {side.logo && (
                  <img
                    src={side.logo}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-[1.35em] w-[1.35em] object-contain"
                  />
                )}
                {side.abbr || side.name}
                {game.state !== "pre" && (
                  <b className="font-semibold tabular-nums">{shortScore(side.score)}</b>
                )}
              </span>
            ))}
            <span
              className={isLiveNow(game) ? undefined : "text-ink-subtle"}
              style={isLiveNow(game) ? { color: "var(--bp-live)" } : undefined}
            >
              {when(game)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
