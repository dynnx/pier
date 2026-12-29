import { useMemo } from "react";
import type { SportsGame } from "@/lib/sports/espn-types";
import {
  involvesTeam,
  mergeGames,
  useTeamSchedule,
  type FavouriteTeam,
} from "@/lib/sports/favourites";
import { useCoveredScores } from "@/lib/sports/hide-scores";
import { fmtClock } from "@/views/live/live-home/now-format";
import { useSports } from "@/views/live/live-home/use-sports";

export function kickoffParts(ms: number, locale: string): { day: string; time: string } {
  if (!ms || Number.isNaN(ms)) return { day: "", time: "" };
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  const day = sameDay
    ? ""
    : d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
  return { day, time: fmtClock(ms) };
}

export function kickoffLabel(ms: number, locale: string): string {
  const { day, time } = kickoffParts(ms, locale);
  return [day, time].filter(Boolean).join(" ");
}

export function useTeamGames(
  team: FavouriteTeam | null,
  board?: SportsGame[],
): { games: SportsGame[]; loading: boolean } {
  const { games: published, loading } = useTeamSchedule(team);
  const schedule = useCoveredScores(published);
  const ownBoard = !board;
  const leagues = useMemo(
    () => (team && ownBoard ? [team.leagueKey] : []),
    [team?.leagueKey, ownBoard],
  );
  const polled = useSports({ enabled: !!team && ownBoard, leagues });
  const live = board ?? polled;
  const games = useMemo(() => {
    if (!team) return [];
    return mergeGames(
      schedule,
      live.filter((g) => involvesTeam(g, team)),
    );
  }, [schedule, live, team]);
  return { games, loading };
}
