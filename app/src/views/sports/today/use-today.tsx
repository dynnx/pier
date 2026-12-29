import { lazy, Suspense, useMemo, useState } from "react";
import { useSettings } from "@/lib/settings";
import { CALENDAR_SOURCE } from "@/lib/sports/calendar-sports";
import type { SportsGame } from "@/lib/sports/espn-types";
import type { EsportsMatch } from "@/lib/sports/esports-feeds";
import type { EsportsStream } from "@/lib/sports/esports-streams";
import { involvesTeam, type FavouriteTeam } from "@/lib/sports/favourites";
import { followsDriver, useDrivers } from "@/lib/sports/followed-drivers";
import { dayTimeline, isLiveNow } from "@/lib/sports/front-page";
import { uncovered, useCoveredScores } from "@/lib/sports/hide-scores";
import { gameKey } from "@/lib/sports/hub-cache";
import { showsHomeRow } from "@/lib/sports/home-rows";
import { settled } from "@/lib/sports/match-night";
import { isUnderWay, pickBigPicture } from "@/lib/sports/sports-page";
import { gameSpan, oneCard } from "@/lib/sports/today-page";
import { useFollowedEsportsTeams } from "../esports-follow-button";
import { useTitleRace } from "./use-title-race";
import type { TodayEsports } from "./use-today-esports";

const RECENT = 2 * 86_400_000;

const Match = lazy(() => import("../esports-match").then((m) => ({ default: m.EsportsMatchView })));
const Team = lazy(() =>
  import("../esports-profile").then((m) => ({ default: m.EsportsTeamProfile })),
);
const Broadcast = lazy(() =>
  import("../esports-broadcast").then((m) => ({ default: m.EsportsBroadcast })),
);

export type TodayProps = {
  games: SportsGame[];
  esports: TodayEsports;
  leagues: readonly string[];
  /** One sport's page, or "all". */
  group: string;
  teams: readonly FavouriteTeam[];
  /** Nobody chose a sport yet. */
  asks: boolean;
  active: boolean;
  now: number;
  onOpen: (game: SportsGame) => void;
  onSchedule: () => void;
  onCustomize: () => void;
};

/** What leads, what else is on, what comes and what was missed. Both looks of the page draw this. */
export function useToday({ games, esports, leagues, teams, now, onOpen }: TodayProps) {
  const { settings } = useSettings();
  const drivers = useDrivers();
  const esportsTeams = useFollowedEsportsTeams();
  const [match, setMatch] = useState<EsportsMatch | null>(null);
  const [stream, setStream] = useState<EsportsStream | null>(null);
  const [teamId, setTeamId] = useState<number | null>(null);
  const shown = useMemo(
    () =>
      settings.sportsOnlyMyTeams && (teams.length || esportsTeams.length)
        ? esports.games.filter((game) => esports.followed(esports.matchOf(game)!))
        : esports.games,
    [esports, settings.sportsOnlyMyTeams, teams.length, esportsTeams.length],
  );
  const matches = useCoveredScores(shown);
  const showsRow = (row: "live" | "schedule") => showsHomeRow(settings.sportsHiddenRows, row);
  const all = useMemo(
    () =>
      oneCard([...games, ...matches]).map((game) => settled(game, esports.matchOf(uncovered(game)))),
    [games, matches, esports],
  );
  const open = (game: SportsGame) => {
    const found = esports.matchOf(uncovered(game));
    if (found) setMatch(found);
    else onOpen(game);
  };
  const mine = (game: SportsGame) => {
    const found = esports.matchOf(uncovered(game));
    return (
      (found ? esports.followed(found) : teams.some((team) => involvesTeam(game, team))) ||
      // Who starts is no secret; only the order is.
      !!uncovered(game).field?.some((side) => followsDriver(drivers, side.name))
    );
  };
  const live = all.filter(isLiveNow);
  const under = all.filter((game) => isUnderWay(game, now));
  const ownLive = live.filter(mine);
  const day = useMemo(() => dayTimeline(all, teams, now), [all, teams, now]);
  // A match someone follows leads; otherwise races and games come before the esports feed.
  const lead =
    pickBigPicture(ownLive, teams, now) ??
    pickBigPicture(live.filter((game) => !esports.matchOf(uncovered(game))), teams, now) ??
    live[0] ??
    pickBigPicture(all, teams, now) ??
    day.anytime[0];
  const leadKey = lead && gameKey(lead);
  const rest = (list: SportsGame[]) => {
    const unique = [...new Map(list.map((game) => [gameKey(game), game])).values()].filter(
      (game) => gameKey(game) !== leadKey,
    );
    return [...unique.filter(mine), ...unique.filter((game) => !mine(game))];
  };
  const on = showsRow("live") ? [...rest(live), ...rest(under)] : [];
  const today = [...day.earlier, ...day.now, ...day.later];
  const next = day.later[0];
  const ahead = all.filter(
    (game) =>
      game.state === "pre" &&
      // Without a start time an event counts for its whole day.
      (game.startMs > now || isUnderWay(game, now) || day.anytime.includes(game)),
  );
  // One line per sport, so a sport with many events does not push out the others.
  const eachNext = [
    ...new Map(
      [...ahead]
        .sort((a, b) => b.startMs - a.startMs)
        .filter((game) => gameKey(game) !== leadKey)
        .map((game) => [game.league, game]),
    ).values(),
  ].sort((a, b) => gameSpan(a).start.localeCompare(gameSpan(b).start) || a.startMs - b.startMs);
  const missed = all
    .map(uncovered)
    .filter(
      (game) =>
        game.state === "post" &&
        !game.calledOff &&
        game.source !== CALENDAR_SOURCE &&
        now - game.startMs < RECENT,
    )
    .sort((a, b) => Number(mine(b)) - Number(mine(a)) || b.startMs - a.startMs);
  const raceLive = live.find((game) => game.league === "F1");
  const race = useTitleRace(leagues.includes("F1"), now, raceLive);
  // The table would give away a race that is still covered beside it.
  const hidden =
    settings.sportsHideScores ||
    (!race.counting && (race.fresh || missed.some((game) => game.league === "F1")));
  const dialogs = (
    <Suspense fallback={null}>
      {match && !stream && teamId === null && (
        <Match match={match} onClose={() => setMatch(null)} onWatch={setStream} onTeam={setTeamId} />
      )}
      {teamId !== null && !stream && <Team teamId={teamId} onClose={() => setTeamId(null)} />}
      {stream && (
        <Broadcast
          key={stream.url}
          stream={stream}
          onClose={() => {
            setStream(null);
            setMatch(null);
            setTeamId(null);
          }}
        />
      )}
    </Suspense>
  );
  return {
    all,
    lead,
    live,
    on,
    day,
    today,
    ahead,
    next,
    eachNext,
    missed,
    race,
    hidden,
    drivers,
    esportsTeams,
    mine,
    open,
    showsRow,
    setStream,
    dialogs,
  };
}
