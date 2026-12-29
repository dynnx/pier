import type { SportsGame } from "@/lib/sports/espn-types";
import { isEvent } from "@/lib/sports/sports-page";
import { scoreText } from "../page/game-text";
import { isEsports } from "./names";

/** The first three, the score, or who won. Empty when the source names none of them. */
export function resultOf(game: SportsGame): string {
  if (game.field?.length && isEvent(game))
    return game.field
      .slice(0, 3)
      .map((side, i) => `${i + 1} ${side.name}`)
      .join("  ");
  const sides = isEsports(game) ? [game.home, game.away] : [game.away, game.home];
  const scores = sides.map((side) => scoreText(side).text);
  return scores.every(Boolean)
    ? scores.join(" – ")
    : (sides.find((side) => side.winner)?.name ?? "");
}
