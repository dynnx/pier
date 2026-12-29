import { useMemo } from "react";
import type { SportsGame } from "@/lib/sports/espn-types";
import { canCount, titleRace } from "@/lib/sports/today-page";
import { useF1 } from "../use-f1";

const FRESH = 3 * 86_400_000;

/** The Formula 1 season: its table, its rounds, and what a race under way would do to it. */
export function useTitleRace(on: boolean, now: number, live?: SportsGame) {
  const year = new Date(now).getFullYear();
  const current = useF1(on ? `${year}/driverstandings/?limit=100` : "");
  const empty = !!current.data && !current.data.MRData.StandingsTable?.StandingsLists.length;
  // A season without a race yet: last year's table is the last one there is.
  const last = useF1(on && empty ? `${year - 1}/driverstandings/?limit=100` : "");
  const calendar = useF1(on ? `${year}/?limit=100` : "");
  const next = useF1(on ? `${year + 1}/?limit=100` : "");
  const table = (empty ? last : current).data?.MRData.StandingsTable?.StandingsLists[0];
  const rounds = calendar.data?.MRData.RaceTable?.Races ?? [];
  const today = new Date(now).toISOString().slice(0, 10);
  const left = rounds.filter((race) => race.date >= today).length;
  const following = next.data?.MRData.RaceTable?.Races ?? [];
  const season = rounds.some((race) => race.date > today) ? rounds : following;
  // The table already has this race once its round is counted.
  const round = rounds.find((race) => race.date === today)?.round;
  // A race of the last two days may not have been watched yet. Not knowing counts as fresh.
  const counted = rounds.find((race) => race.round === table?.round);
  const fresh =
    !empty && (!counted || now - Date.parse(`${counted.date}T00:00:00Z`) < FRESH);
  const names = live?.lap ? (live.field ?? []).map((side) => side.name) : [];
  const counts =
    !!round &&
    Number(table?.round) < Number(round) &&
    canCount(table?.DriverStandings ?? [], names);
  const order = counts ? names : undefined;
  const rows = useMemo(
    () => titleRace(table?.DriverStandings ?? [], order),
    [table, order?.join("|")],
  );
  return {
    rows,
    counting: counts,
    fresh,
    year: table?.season,
    /** No round left: the table is final. */
    over: rounds.length > 0 && !left,
    season,
    loading: current.loading || last.loading,
    failed: current.failed && !rows.length,
    retry: current.retry,
  };
}
export type TitleRace = ReturnType<typeof useTitleRace>;
