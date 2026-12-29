import { useSyncExternalStore } from "react";
import {
  manualWatchedRawKeys,
  manualWatchedVersion,
  subscribeManualWatched,
} from "./manual-watched";
import { isMovieWatchedLocal, movieWatchedVersion, subscribeMovieWatched } from "./movie-watched";
import { isWatchedFlagged, useWatchedFlagIds } from "./watched-flag";
import type { WatchStep } from "./watch-order";

export type StepSeen = { seen: number; all: boolean };

let marks = { version: -1, of: new Map<string, Set<number>>() };

/** The episode numbers ticked for a title, under whatever season they are kept. */
function marksOf(id: string): Set<number> {
  const version = manualWatchedVersion();
  if (marks.version !== version) {
    marks = { version, of: new Map() };
    // Once for all titles: a long row must not read a long history for every card.
    for (const key of manualWatchedRawKeys()) {
      const [name, season, episode] = key.split("|");
      if (!(Number(season) > 0 && Number(episode) > 0)) continue;
      const title = name.replace(/^series:/, "");
      const held = marks.of.get(title);
      if (held) held.add(Number(episode));
      else marks.of.set(title, new Set([Number(episode)]));
    }
  }
  return marks.of.get(id) ?? new Set();
}

/**
 * An entry numbers its own episodes from 1, but a mark is also kept under IMDb's number, which may
 * go on from the season before: episode 1 is then 13 as well, and that is no second episode.
 */
function ownNumbers(kept: Set<number>, { episodes, before = [] }: WatchStep): Set<number> {
  if (!episodes) return kept;
  const own = [...kept].filter((n) => n <= episodes);
  const real = (off: number) => own.filter((n) => !kept.has(n - off) || kept.has(n + off));
  const shifted = before.find((off) => own.length > 0 && real(off).every((n) => kept.has(n + off)));
  return new Set(shifted ? real(shifted) : own);
}

/** What this person has seen of it, from the marks Pier keeps. `otherIds` are more ids of the same title. */
export function stepSeen(step: WatchStep, otherIds: string[] = []): StepSeen {
  const { id } = step.meta;
  if (step.kind === "film" && isMovieWatchedLocal(id, otherIds)) return { seen: 1, all: true };
  const numbers = ownNumbers(marksOf(id), step);
  const all =
    [id, ...otherIds].some(isWatchedFlagged) ||
    (step.episodes !== undefined && numbers.size >= step.episodes);
  return { seen: numbers.size, all };
}

/** Changes whenever something is ticked or unticked. */
export function useSeenVersion(): string {
  const episodes = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);
  const films = useSyncExternalStore(subscribeMovieWatched, movieWatchedVersion);
  const flags = useWatchedFlagIds();
  return `${episodes}|${films}|${flags.size}`;
}
