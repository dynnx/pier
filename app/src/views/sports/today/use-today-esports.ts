import { useMemo } from "react";
import type { SportsGame } from "@/lib/sports/espn-types";
import { followsEsportsMatch } from "@/lib/sports/esports-followed-teams";
import { currentEsportsMatches, type EsportsMatch } from "@/lib/sports/esports-feeds";
import { esportsRailGames, selectedEsportsFeeds } from "@/lib/sports/esports-match-rail";
import { esportsSportsGame } from "@/lib/sports/esports-sports-game";
import { gameKey } from "@/lib/sports/hub-cache";
import { useFollowedEsportsTeams } from "../esports-follow-button";
import { useEsports } from "../use-esports";

const FRESH = 3 * 60_000;
const known = (match: EsportsMatch) =>
  match.teams.every((team) => team.name.trim() && !/^tb[da]\b/i.test(team.name.trim()));

/** The esports matches of the chosen games, in the same shape as every other event of the page. */
export function useTodayEsports(leagueKeys: readonly string[], active: boolean, refresh: number) {
  const teams = useFollowedEsportsTeams();
  const games = useMemo(() => esportsRailGames(leagueKeys) ?? [], [leagueKeys]);
  const feed = useEsports("all", active && games.length > 0, refresh, { profiles: false, games });
  return useMemo(() => {
    const followed = (match: EsportsMatch) => followsEsportsMatch(teams, match);
    const feeds = selectedEsportsFeeds(
      games.flatMap((game) => feed.feeds[game] ?? []),
      leagueKeys,
      followed,
    );
    const matches = currentEsportsMatches(
      feeds.flatMap((item) =>
        item.matches.filter(
          (match) =>
            known(match) &&
            // A live score that stopped updating is not live any more.
            (match.state !== "live" || (item.status === "ready" && feed.now - item.fetchedAt < FRESH)),
        ),
      ),
      feed.now,
    );
    const byKey = new Map<string, EsportsMatch>();
    const list: SportsGame[] = matches.map((match) => {
      const game = esportsSportsGame(match);
      byKey.set(gameKey(game), match);
      return game;
    });
    return {
      games: list,
      matchOf: (game: SportsGame) => byKey.get(gameKey(game)),
      followed,
      loading: feed.pending.length > 0 && feeds.length === 0,
      unavailable: feeds.some((item) => item.status !== "ready"),
    };
  }, [feed.feeds, feed.now, feed.pending.length, games, leagueKeys, teams]);
}
export type TodayEsports = ReturnType<typeof useTodayEsports>;
