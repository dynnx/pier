import { isDelayed, overWord } from "@/lib/sports/event-status";
import { esportsGame } from "@/lib/sports/esports-catalog";
import { esportsRailGames } from "@/lib/sports/esports-match-rail";
import type { SportsGame } from "@/lib/sports/espn-types";
import { gameTitle, leagueName as sportName } from "../page/game-text";

type Translate = (key: string, values?: Record<string, string | number>) => string;

// Esports matches carry the name of their game here, which is not always a league of the catalog.
const GAMES: Record<string, string> = { LOL: "lol", R6: "r6", OWCS: "overwatch", CDL: "cod" };

export const isEsports = (game: Pick<SportsGame, "source">) =>
  game.source === "esports-arena" || game.source === "opendota";

const gameOf = (game: SportsGame) =>
  esportsGame(GAMES[game.league] ?? esportsRailGames([game.league])?.[0] ?? "");

export const leagueName = (game: SportsGame, t: Translate): string =>
  isEsports(game) ? (gameOf(game)?.name ?? game.league) : sportName(game, t);

export const shortLeague = (game: SportsGame, t: Translate): string =>
  isEsports(game) ? (gameOf(game)?.shortName ?? game.league) : sportName(game, t);

export const titleOf = (game: SportsGame, t: Translate): string =>
  isEsports(game) ? `${game.home.name} – ${game.away.name}` : gameTitle(game, t);

/** What stands in place of a start that no longer holds, or of an end. */
export const standing = (game: SportsGame, t: Translate): string | undefined =>
  isDelayed(game)
    ? t("Delayed")
    : game.calledOff
      ? overWord(game, t)
      : game.state === "post"
        ? t("Finished")
        : undefined;
