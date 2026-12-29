import { useEffect, useState } from "react";
import type { SportsGame } from "@/lib/sports/espn-types";
import {
  cachedLeagueTeams,
  matchSides,
  outcomeFor,
  type FavouriteTeam,
} from "@/lib/sports/favourites";
import { isLiveNow, shortScore } from "@/lib/sports/front-page";
import { teamPaint, type TeamPaint } from "@/lib/sports/team-colors";
import { fetchTeamSummaryLine, type TeamSummaryLine } from "@/lib/sports/team-summary-line";
import { kickoffLabel } from "../team-games";
import { nickname } from "./game-text";

const PLAIN: TeamPaint = { color: "#2b2e35", ink: "#ffffff" };
export const OUTCOME_WORD = { win: "Won", draw: "Drew", loss: "Lost" } as const;

/** Where the team stands, once it is known. */
export function useTeamSummary(team: FavouriteTeam): TeamSummaryLine | null {
  const [line, setLine] = useState<TeamSummaryLine | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetchTeamSummaryLine(team.leagueKey, team.id, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setLine(next);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [team.leagueKey, team.id]);
  return line;
}

/** A team's own color, from whichever answer has it first. */
export function teamCardPaint(team: FavouriteTeam, games: SportsGame[], line: TeamSummaryLine | null) {
  const played = games.map((game) => matchSides(game, team).own).find((side) => side.color);
  const listed = cachedLeagueTeams(team.leagueKey).find((item) => item.id === team.id);
  return (
    teamPaint(played?.color, played?.altColor) ??
    teamPaint(line?.color, line?.altColor) ??
    teamPaint(listed?.color, listed?.altColor) ??
    PLAIN
  );
}

/** One game of a team in one line: "Won 112–104 at Heat", "Sun 12:25 PM at 49ers". */
export function teamGameText(
  game: SportsGame,
  team: FavouriteTeam,
  t: (key: string) => string,
  locale: string,
): string {
  const { own, opponent, atHome } = matchSides(game, team);
  const against = `${t(atHome ? "vs" : "at")} ${nickname(opponent)}`;
  if (isLiveNow(game)) return `${t("Live")} ${against}`;
  if (game.state !== "post") return `${kickoffLabel(game.startMs, locale)} ${against}`;
  if (game.scoreCovered) return t("Last result hidden");
  const outcome = outcomeFor(game, team);
  const score = `${shortScore(own.score) || "0"}–${shortScore(opponent.score) || "0"}`;
  return `${t(outcome ? OUTCOME_WORD[outcome] : "Last")} ${score} ${against}`;
}
