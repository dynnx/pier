import type { SportsGame } from "@/lib/sports/espn-types";
import { involvesTeam, type FavouriteTeam } from "@/lib/sports/favourites";
import { eventCards, gameKey } from "@/lib/sports/hub-cache";

/** A television asks for few leagues at once: each one is its own list of games to read. */
export const TV_LEAGUES = 8;
const WEEK_MS = 7 * 86_400_000;
const ROW_GAMES = 24;

/** The games of the next seven days that are not over, followed teams first within a day. */
export function weekGames(
  games: SportsGame[],
  teams: readonly FavouriteTeam[],
  now: number,
): SportsGame[] {
  const open = eventCards(games.filter((game) => game.state !== "post"));
  const mine = new Set(
    open.filter((game) => teams.some((team) => involvesTeam(game, team))).map(gameKey),
  );
  const day = (game: SportsGame) => new Date(game.startMs).setHours(0, 0, 0, 0);
  return open
    .filter((game) => game.state === "in" || (game.startMs >= now && game.startMs - now < WEEK_MS))
    .sort(
      (a, b) =>
        day(a) - day(b) ||
        Number(mine.has(gameKey(b))) - Number(mine.has(gameKey(a))) ||
        a.startMs - b.startMs,
    )
    .slice(0, ROW_GAMES);
}

/** The part of a long list that is up now. The strip turns a page at a time: nothing scrolls. */
export function stripPage<T>(items: readonly T[], size: number, turn: number): T[] {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const at = (turn % pages) * size;
  return items.slice(at, at + size);
}
