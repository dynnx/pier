import { useCallback, useMemo, useSyncExternalStore } from "react";
import { loadStoredSettings } from "@/lib/settings/load";
import { useSettings } from "@/lib/settings";
import type { SportsGame, SportsSide } from "./espn-types";
import { FIELD_GROUPS } from "./espn-parse";
import { gameKey } from "./hub-cache";
import { hubLeague } from "./hub-data";

/** What stands where a covered score would be. */
export const COVERED_SCORE = "•";

// Asking to see a score counts until the app is closed, not for good.
let revealed: ReadonlySet<string> = new Set();
const subs = new Set<() => void>();

const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
};
const snapshot = () => revealed;

export function revealScore(key: string): void {
  if (revealed.has(key)) return;
  revealed = new Set(revealed).add(key);
  for (const cb of subs) cb();
}

/** The way back: the score under `key` waits to be asked for again. */
export function coverAgain(key: string): void {
  if (!revealed.has(key)) return;
  const next = new Set(revealed);
  next.delete(key);
  revealed = next;
  for (const cb of subs) cb();
}

/** For code outside React, such as notifications. */
export function scoresAreHidden(): boolean {
  return loadStoredSettings().sportsHideScores === true;
}

function coverSide(side: SportsSide): SportsSide {
  return {
    ...side,
    score: COVERED_SCORE,
    winner: false,
    periods: undefined,
    currentPoint: undefined,
    serving: undefined,
  };
}

const NOBODY: SportsSide = {
  id: "",
  name: "",
  abbr: "",
  logo: "",
  score: COVERED_SCORE,
  winner: false,
};

/** Races and leaderboards list first place as home and second as away: the names are the result. */
const isPlaced = (game: SportsGame) =>
  !!game.field?.length || FIELD_GROUPS.has(hubLeague(game.league)?.group ?? "");

const covered = new WeakMap<SportsGame, SportsGame>();
const originals = new WeakMap<SportsGame, SportsGame>();

/**
 * The game without its score, winner or running order. Pages read the copy, so a page that
 * was never told about this setting cannot give a result away.
 */
export function coverScore<T extends SportsGame>(game: T): T {
  if (game.state === "pre" || game.scoreCovered) return game;
  const held = covered.get(game);
  if (held) return held as T;
  const placed = isPlaced(game);
  const next = {
    ...game,
    home: placed ? NOBODY : coverSide(game.home),
    away: placed ? NOBODY : coverSide(game.away),
    field: undefined,
    detail: game.state === "post" ? "" : game.detail,
    scoreCovered: true as const,
  };
  covered.set(game, next);
  originals.set(next, game);
  return next as T;
}

/** The game as its feed gave it. What is looked up and kept for later starts from this one. */
export const uncovered = (game: SportsGame): SportsGame => originals.get(game) ?? game;

export function coverScores(
  games: SportsGame[],
  hidden: boolean,
  shown: ReadonlySet<string> = revealed,
): SportsGame[] {
  if (!hidden) return games;
  let changed = false;
  const next = games.map((game) => {
    if (shown.has(gameKey(game))) return game;
    const cover = coverScore(game);
    if (cover !== game) changed = true;
    return cover;
  });
  return changed ? next : games;
}

/** Covers the scores of a list while "Hide scores until I ask" is on. */
export function useCoveredScores(games: SportsGame[]): SportsGame[] {
  const { settings } = useSettings();
  const shown = useSyncExternalStore(subscribe, snapshot, snapshot);
  const hidden = settings.sportsHideScores;
  return useMemo(() => coverScores(games, hidden, shown), [games, hidden, shown]);
}

/** One game on its own page: covered until its score is asked for, then as it really is. */
export function useGameCover(game: SportsGame): {
  game: SportsGame;
  covered: boolean;
  reveal: () => void;
} {
  const { covered: hide, reveal } = useScoreCover(gameKey(game));
  const real = uncovered(game);
  const shown = hide ? coverScore(real) : real;
  return { game: shown, covered: shown.scoreCovered === true, reveal };
}

/** Whether the score under `key` is covered right now, and the way to see it. */
export function useScoreCover(key: string): { covered: boolean; reveal: () => void } {
  const { settings } = useSettings();
  const shown = useSyncExternalStore(subscribe, snapshot, snapshot);
  const reveal = useCallback(() => revealScore(key), [key]);
  return { covered: settings.sportsHideScores && !shown.has(key), reveal };
}
