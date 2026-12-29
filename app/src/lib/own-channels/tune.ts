import type { Meta } from "@/lib/cinemeta";
import { episodesOf, lineupAt, slotAfter, slotAt, type OwnChannel, type Slot } from "./schedule";

// Which title of an own channel plays, and from where.

const MINUTE = 60_000;
/** Up to here behind, the next title still starts at its beginning. */
const LATE_MS = 10 * MINUTE;
const MAX_FAILS = 8;

export type OwnTune = {
  channel: string;
  name: string;
  /** When its programme starts: that tells which one it is. */
  slot: number;
  /** Where to start, in milliseconds. Without it: at the minute that runs now. */
  at?: number;
  /** Watching it counts as watched. */
  count: boolean;
  /** How many titles in a row had nothing that plays. */
  failed?: number;
};

const tuneTo = (channel: OwnChannel, slot: Slot, at?: number): OwnTune => ({
  channel: channel.id,
  name: channel.name,
  slot: slot.start,
  count: channel.count,
  ...(at !== undefined && { at }),
});

export function tuneIn(channel: OwnChannel, now: number, fromStart = false): OwnTune | null {
  const slot = slotAt(channel, now);
  return slot && tuneTo(channel, slot, fromStart ? 0 : undefined);
}

/** Worked out when the video opens: finding a source can take a minute. */
export const startOf = (tune: OwnTune, now: number): number =>
  Math.max(0, tune.at ?? now - tune.slot);

/** What follows it. `failed`: nothing played it, so the next one starts at once. */
export function nextOn(
  channel: OwnChannel | null,
  tune: OwnTune,
  now: number,
  failed = false,
): OwnTune | null {
  if (!channel) return null;
  const slot = slotAt(channel, tune.slot);
  const next = slot && slotAfter(channel, slot);
  const count = failed ? { failed: (tune.failed ?? 0) + 1 } : {};
  if (next && (failed || now - next.start <= LATE_MS))
    return { ...tuneTo(channel, next, 0), ...count };
  const live = slotAt(channel, now);
  return live && { ...tuneTo(channel, live), ...count };
}

/** Everything on it was tried, or so much in a row that another would not play either. */
export function giveUp(channel: OwnChannel, tune: OwnTune): boolean {
  const items = lineupAt(channel, tune.slot)?.items ?? [];
  const all = items.reduce((sum, item) => sum + episodesOf(item), 0);
  return (tune.failed ?? 0) + 1 >= Math.min(MAX_FAILS, all);
}

/** It is shorter than was thought, and its minute lies behind the end. */
export const endedAtOnce = (durationSec: number, startSec: number): boolean =>
  durationSec > 0 && startSec > 0 && startSec >= durationSec - 30;

/** The source that was found, as a channel plays it. */
export const onChannel = <T extends object>(src: T, tune: OwnTune, now: number) => ({
  ...src,
  ownChannel: tune,
  startPositionMs: startOf(tune, now),
});

type Watched = {
  meta: Meta;
  ownChannel?: OwnTune;
  episode?: unknown;
  imdbId?: string;
  homeServer?: unknown;
  continuation?: unknown;
  queueItemId?: string;
  suppressCloudSync?: boolean;
};

/** True for a channel that leaves Continue Watching and everything watched alone. */
export const leavesNoTrace = (src: { ownChannel?: OwnTune }): boolean =>
  !!src.ownChannel && !src.ownChannel.count;

/** The source as everything that records watching gets it: what the channel plays has no name there. */
export function unrecorded<T extends Watched>(src: T): T {
  if (!leavesNoTrace(src)) return src;
  return {
    ...src,
    meta: { id: "iptv:own-channel", type: "tv", name: "" },
    title: "",
    subtitle: undefined,
    episode: undefined,
    imdbId: undefined,
    homeServer: undefined,
    continuation: undefined,
    queueItemId: undefined,
    suppressCloudSync: true,
  };
}
