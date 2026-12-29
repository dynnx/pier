import type { SportsGame } from "@/lib/sports/espn-types";
import type { FavouriteTeam } from "@/lib/sports/favourites";

export type BpSportsMode = "for-you" | "live" | "schedule" | "hot" | "explore";

export type BpSportsWeek = { title: string; games: SportsGame[] };

export type BpSportsRowModel = {
  key: string;
  title: string;
  description?: string;
  games: SportsGame[];
  /** What the row is made of, when it is not a row of games. */
  kind?: "ask" | "day" | "teams" | "follow" | "title" | "missed" | "rounds" | "who" | "explore";
  /** Of the "day" row: what is over, last first. */
  finished?: SportsGame[];
  /** Of the "day" row: the next weeks, a line for each sport. */
  weeks?: BpSportsWeek[];
  /** Of the "teams" row. */
  teams?: FavouriteTeam[];
};

export type BpSportsSubject = { game: SportsGame | null; group: string };

export type BpSportsSelect = (game: SportsGame) => void;
