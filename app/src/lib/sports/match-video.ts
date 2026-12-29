import { useSyncExternalStore } from "react";
import { durableSetItem } from "@/lib/durable-store";
import type { IptvChannel } from "@/lib/iptv/types";
import type { SportsGame } from "./espn-types";
import { gameKey } from "./hub-cache";
import { isStart, type MatchMoment } from "./match-moments";

/** What the player has to know to place a match in a video. */
export type MatchVideo = {
  /** What the person's kick-off is remembered under. Never an address: those can hold a password. */
  key: string;
  /** The real time of the first second, where it is known. */
  startMs: number | null;
  endMs?: number;
  game?: SportsGame;
  /** What the game is looked up by when it is not known yet. */
  title?: string;
  /** A channel that keeps its programmes: any other time is opened as a video of its own. */
  channel?: IptvChannel;
  /** Where to go in this video once it plays. */
  seekSec?: number;
  /** The key moment that is on now, on the way to live. */
  tour?: { id: string; atMs: number };
};

/**
 * The score feed and the picture never run in step: a stream is seconds to minutes behind, and a
 * file may start anywhere. Until the person has pressed kick-off, places are a guess and are said
 * to be one.
 */
export type VideoClock = {
  /** The time in the feed that belongs to second 0 of the video, or null when nobody knows. */
  zeroMs: number | null;
  exact: boolean;
};

/** Seconds shown before a moment, so that it can be seen coming. */
export const LEAD_SEC = 10;

const KEY = "harbor.sports.video-sync.v1";
const MOST = 200;
type Saved = { lagMs?: number; zeroMs?: number; at: number };

const listeners = new Set<() => void>();
let held: Record<string, Saved> | null = null;

const real = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function read(): Record<string, Saved> {
  if (held) return held;
  const out: Record<string, Saved> = {};
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved))
      for (const [key, one] of Object.entries(saved as Record<string, Partial<Saved>>))
        if (one && (real(one.lagMs) || real(one.zeroMs)))
          out[key] = { ...one, at: real(one.at) ? one.at : 0 };
  } catch {
    /* nothing readable: every video starts unset */
  }
  return (held = out);
}

function write(next: Record<string, Saved>): void {
  held = Object.fromEntries(
    Object.entries(next)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MOST),
  );
  try {
    durableSetItem(KEY, JSON.stringify(held));
  } catch {
    /* it still counts until Pier closes */
  }
  for (const changed of listeners) changed();
}

/** The same video gets the same key again, also when a channel opens it at another time. */
export function videoKey(video: MatchVideo, game: SportsGame): string {
  return video.key.startsWith("catchup:") ? `${video.key}:${gameKey(game)}` : video.key;
}

/** "This is happening now", said at `positionSec` about a moment of the feed. */
export function setVideoSync(
  key: string,
  startMs: number | null,
  momentMs: number,
  positionSec: number,
): void {
  const zeroMs = momentMs - positionSec * 1000;
  const saved: Saved =
    startMs === null ? { zeroMs, at: Date.now() } : { lagMs: startMs - zeroMs, at: Date.now() };
  write({ ...read(), [key]: saved });
}

export function forgetVideoSync(key: string): void {
  const { [key]: _gone, ...rest } = read();
  write(rest);
}

export function videoClock(startMs: number | null, saved: Saved | undefined): VideoClock {
  if (saved) {
    if (startMs !== null && real(saved.lagMs))
      return { zeroMs: startMs - saved.lagMs, exact: true };
    if (startMs === null && real(saved.zeroMs)) return { zeroMs: saved.zeroMs, exact: true };
  }
  return { zeroMs: startMs, exact: false };
}

export const savedSync = (key: string): Saved | undefined => read()[key];

export function useVideoClock(key: string, startMs: number | null): VideoClock {
  const all = useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    read,
    read,
  );
  return videoClock(startMs, all[key]);
}

/** Where a moment is in the video, or null when that cannot be said. */
export function secondOf(moment: MatchMoment, clock: VideoClock): number | null {
  return moment.atMs === null || clock.zeroMs === null ? null : (moment.atMs - clock.zeroMs) / 1000;
}

/**
 * Which start the person is looking at when they press. With a video whose time is roughly known
 * that is the nearest one, so that a recording that began after kick-off can use the second half.
 */
export function startToSet(
  moments: MatchMoment[],
  clock: VideoClock,
  positionSec: number,
): MatchMoment | null {
  const starts = moments.filter((one) => isStart(one) && one.atMs !== null);
  if (clock.zeroMs === null || starts.length === 0) return starts[0] ?? null;
  const now = clock.zeroMs + positionSec * 1000;
  return starts.reduce((best, one) =>
    Math.abs(one.atMs! - now) < Math.abs(best.atMs! - now) ? one : best,
  );
}

/** No stream runs further off than this, so a press this far from any start is not about it. */
export const NEAR_START_SEC = 10 * 60;

export function isNearStart(start: MatchMoment, clock: VideoClock, positionSec: number): boolean {
  const at = secondOf(start, clock);
  return at === null || Math.abs(at - positionSec) <= NEAR_START_SEC;
}

/** Marks for the seek bar. Only a video that was set gets them: a wrong mark is worse than none. */
export function videoMarks(
  moments: MatchMoment[],
  clock: VideoClock,
  durationSec: number,
): { moment: MatchMoment; startSec: number }[] {
  if (!clock.exact || !(durationSec > 0)) return [];
  return moments.flatMap((moment) => {
    const at = secondOf(moment, clock);
    if (at === null || at < 0 || at > durationSec) return [];
    return [{ moment, startSec: Math.max(0, at - (isStart(moment) ? 0 : LEAD_SEC)) }];
  });
}

/** For tests: reads the saved list again. */
export const rereadVideoSync = () => {
  held = null;
};
