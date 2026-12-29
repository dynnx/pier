import { useEffect, useState } from "react";
import { cachedLeagueTeams, fetchLeagueTeams, type SportsTeam } from "@/lib/sports/favourites";

/** Well-known teams to start with. Names, badges and colors come from the leagues' own lists. */
const FIRST: readonly [league: string, id: string][] = [
  ["NBA", "13"],
  ["NFL", "12"],
  ["EPL", "359"],
  ["NHL", "1"],
  ["EPL", "382"],
  ["NFL", "26"],
  ["BUNDESLIGA", "124"],
  ["NBA", "9"],
];
const LEAGUES = [...new Set(FIRST.map(([league]) => league))];

const known = (): SportsTeam[] =>
  FIRST.flatMap(([league, id]) => cachedLeagueTeams(league).find((team) => team.id === id) ?? []);

/** The ones of the sport being looked at, or of "all". `leagues`: only teams of these. */
export function useTeamsToFollow(
  group: string,
  active: boolean,
  leagues: readonly string[] = LEAGUES,
): SportsTeam[] {
  const [teams, setTeams] = useState(known);
  useEffect(() => {
    if (!active) return;
    let here = true;
    for (const league of LEAGUES.filter((key) => leagues.includes(key)))
      void fetchLeagueTeams(league).then(() => {
        if (here) setTeams(known());
      });
    return () => {
      here = false;
    };
  }, [active, leagues]);
  return teams.filter(
    (team) => leagues.includes(team.leagueKey) && (group === "all" || team.group === group),
  );
}
