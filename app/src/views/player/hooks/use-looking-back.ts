import { useEffect, useMemo, useState } from "react";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import { getPlaybackPosition, subscribePlaybackClock } from "@/lib/player/playback-clock";
import { readResumeMs } from "@/lib/resume";
import type { PlayerSrc } from "@/lib/view";

/** Without a saved place it was seen to the end, or on another device: from here on it counts. */
const NEARLY_ALL = 0.9;

/** Where to go back to, when a source of this visit fails. */
export const askedMoment = (src: PlayerSrc): number | undefined =>
  src.startAsked ? src.startPositionMs : undefined;

/**
 * Somebody opened a moment where a word was met (journey.tsx), which is not going on watching. Until
 * they get past the place that is saved, everything that saves is told that nothing has loaded yet.
 */
export function useSavedSnap(
  src: PlayerSrc,
  season: number | undefined,
  episode: number | undefined,
  snap: PlayerSnapshot,
): PlayerSnapshot {
  const visit = src.startAsked ? [src.meta.id, season, episode].join("|") : null;
  const [past, setPast] = useState<string | null>(null);
  const saved = useMemo(
    () => (visit ? readResumeMs(src.meta.id, season, episode) / 1000 : 0),
    [visit],
  );
  const lookingBack = visit !== null && past !== visit;
  const { durationSec, status } = snap;
  useEffect(() => {
    if (!lookingBack || !durationSec) return;
    const until = Math.min(saved || Infinity, durationSec * NEARLY_ALL);
    const look = () => {
      if (status !== "loading" && getPlaybackPosition() > until) setPast(visit);
    };
    look();
    return subscribePlaybackClock(look, true);
  }, [lookingBack, durationSec, status, saved, visit]);
  return useMemo(
    () =>
      lookingBack
        ? { ...snap, status: "loading", durationSec: 0, positionSec: 0, firstFrameReady: false }
        : snap,
    [lookingBack, snap],
  );
}
