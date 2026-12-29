import { useEffect, useRef, useState } from "react";
import { getPlaybackPosition, subscribePlaybackClock } from "@/lib/player/playback-clock";
import {
  keepReached,
  keptReached,
  reachedUpTo,
  reachedWith,
  type Reached,
} from "@/lib/player/scene-search-state";
import { activeProfileId } from "@/lib/active-profile-id";
import { readResumeEntry } from "@/lib/resume";

const NOTHING: Reached = [[0, 0]];
const KEEP_EVERY_MS = 5000;

/** What the viewer has seen of this title, so that nothing later is given away. */
export function useReached({
  scope,
  metaId,
  season,
  episode,
  ready,
  resumeSec,
  live,
}: {
  /** Changes with the title or episode, not with another source for it. */
  scope: string;
  metaId: string;
  season?: number;
  episode?: number;
  /** The video plays from where it was meant to start. */
  ready: boolean;
  /** Where it is about to go on, or asks to. */
  resumeSec: number | null;
  /** Someone is looking: keep the answer fresh. */
  live: boolean;
}): Reached {
  const seen = useRef<{
    scope: string;
    parts: Reached;
    started: boolean;
    title: string;
    kept: boolean;
  } | null>(null);
  if (seen.current?.scope !== scope) {
    const saved = (readResumeEntry(metaId, season, episode)?.ms ?? 0) / 1000;
    const title = `${activeProfileId()}|${scope}`;
    const kept = keptReached(title);
    seen.current = {
      scope,
      title,
      kept: kept !== null,
      parts: kept ?? reachedUpTo(saved),
      started: false,
    };
  }
  const now = seen.current;
  // Before the start this is the place kept from an earlier sitting; afterwards a new source for it.
  if (resumeSec !== null && !now.started && !now.kept && resumeSec > now.parts[0][1])
    now.parts = reachedUpTo(resumeSec);

  const [, redraw] = useState<Reached>(NOTHING);
  useEffect(() => {
    if (!ready) return;
    now.started = true;
    let shown = -1;
    let keptAt = Date.now();
    const note = () => {
      now.parts = reachedWith(now.parts, getPlaybackPosition());
      if (Date.now() - keptAt > KEEP_EVERY_MS) {
        keptAt = Date.now();
        keepReached(now.title, now.parts);
      }
      const second = Math.floor(getPlaybackPosition());
      if (!live || second === shown) return;
      shown = second;
      redraw(now.parts);
    };
    note();
    const stop = subscribePlaybackClock(note, true);
    return () => {
      stop();
      keepReached(now.title, now.parts);
    };
  }, [now, ready, live]);
  return now.parts;
}
