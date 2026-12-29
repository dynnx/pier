import { useSyncExternalStore } from "react";
import type { PlayEpisode } from "@/lib/view";

let opener: (() => void) | null = null;
const listeners = new Set<() => void>();

/** The open player says how its scene search is opened. Null: nothing to search here. */
export function setSceneSearchOpener(open: () => void): () => void {
  opener = open;
  listeners.forEach((tell) => tell());
  return () => {
    if (opener !== open) return;
    opener = null;
    listeners.forEach((tell) => tell());
  };
}

export function useSceneSearchOpener(): (() => void) | null {
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => opener,
    () => opener,
  );
}

export type Reached = Array<[number, number]>;

/** Everything up to here was seen in an earlier sitting. */
export const reachedUpTo = (sec: number): Reached => [[0, Math.max(0, sec)]];

/** What lies between two looks at the clock while it plays. Anything longer was skipped. */
const BRIDGED_SEC = 5;

/** The parts that were played. The first always starts at 0. */
export function reachedWith(parts: Reached, sec: number): Reached {
  if (!Number.isFinite(sec) || sec < 0) return parts;
  const inside = parts.find(([from, to]) => sec >= from && sec <= to);
  if (inside) return parts;
  const all: Reached = [...parts, [sec, sec]];
  all.sort((a, b) => a[0] - b[0]);
  const out: Reached = [];
  for (const [from, to] of all) {
    const last = out[out.length - 1];
    if (last && from - last[1] <= BRIDGED_SEC) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

export function wasReached(parts: Reached, sec: number): boolean {
  return parts.some(([from, to]) => sec >= from && sec <= to + 1);
}

/** Whether an episode's lines may be shown before the viewer asks for them. */
export function episodeIsOpen(
  other: { season: number; episode: number },
  current: PlayEpisode,
  watched: boolean,
): boolean {
  if (watched) return true;
  // A special can belong anywhere in the show.
  if (other.season <= 0 || current.season <= 0) return false;
  return (
    other.season < current.season ||
    (other.season === current.season && other.episode < current.episode)
  );
}

type SceneJump = { shows: string[]; season: number; episode: number; sec: number; at: number };
let jump: SceneJump | null = null;
const JUMP_LASTS_MS = 3 * 60_000;

/** A scene in another episode: kept until that episode has opened. */
export function setSceneJump(to: Omit<SceneJump, "at">, now = Date.now()): void {
  jump = { ...to, at: now };
}

type Playing = { shows: readonly string[]; season?: number; episode?: number };

/** The names a show goes by: the next episode can open from a file that has another id for it. */
export const showNames = (
  metaId: string,
  imdbId: string | null | undefined,
  name: string,
): string[] =>
  [metaId, imdbId ?? "", name.trim() && `name:${name.trim().toLowerCase()}`].filter(Boolean);

export function sceneJumpWaits(playing: Playing, now = Date.now()): boolean {
  return (
    jump !== null &&
    now - jump.at <= JUMP_LASTS_MS &&
    jump.shows.some((name) => playing.shows.includes(name)) &&
    jump.season === playing.season &&
    jump.episode === playing.episode
  );
}

/** The time to go to, once, if this is the episode that was asked for. */
export function takeSceneJump(playing: Playing, now = Date.now()): number | null {
  if (!sceneJumpWaits(playing, now)) return null;
  const sec = jump!.sec;
  jump = null;
  return sec;
}

export function clearSceneJump(): void {
  jump = null;
}

/** The episode with the scene was not opened after all. */
export function cancelSceneJump(from: { season?: number; episode?: number }): void {
  if (jump?.season === from.season && jump?.episode === from.episode) jump = null;
}

const GAPS_KEY = "harbor.scene-gaps.v1";
const MOST_TITLES = 60;
const MOST_PARTS = 200;

function readGaps(): Record<string, Reached> {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(GAPS_KEY) ?? "{}");
    return all && typeof all === "object" ? (all as Record<string, Reached>) : {};
  } catch {
    return {};
  }
}

/** The parts seen of a title that was not watched in one go. Null: nothing was skipped. */
export function keptReached(title: string): Reached | null {
  const parts = readGaps()[title];
  const fine =
    Array.isArray(parts) &&
    parts.length > 0 &&
    parts.every((part) => Array.isArray(part) && part.length === 2 && part.every(Number.isFinite));
  return fine ? parts.map(([from, to]) => [from, to]) : null;
}

/** Kept on this device only, so that the place to go on from doesn't open what was skipped. */
export function keepReached(title: string, parts: Reached): void {
  const all = readGaps();
  if (parts.length < 2 && !(title in all)) return;
  delete all[title];
  if (parts.length > 1)
    all[title] = parts
      .slice(0, MOST_PARTS)
      .map(([from, to]) => [Math.round(from * 10) / 10, Math.round(to * 10) / 10]);
  try {
    const entries = Object.entries(all).slice(-MOST_TITLES);
    localStorage.setItem(GAPS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Full: covering falls back to the place to go on from.
  }
}
