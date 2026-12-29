import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { CastDeviceInfo } from "@/lib/cast";
import type { PlayerSnapshot } from "@/lib/player/bridge";

export type CastHandoff = {
  /** Another video is about to load: the TV lets go of the old one. True when the new one goes there. */
  begin: () => boolean;
  /** The new video is ready here, paused; the TV starts it at `startSec`. */
  ready: (startSec: number) => void;
  /** The new video did not load, or someone picked a device by hand. */
  drop: () => void;
  /** The picture belongs to a TV, so nothing may start playing here. */
  busy: () => boolean;
};

export type HandoffStart = { startSec: number; isCurrent: () => boolean };

const TRACKS_WAIT_MS = 3000;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Keeps a running cast on its TV when the player moves on to another video. */
export function useCastHandoff(params: {
  leaveForNext: () => CastDeviceInfo | null;
  isVideoCasting: () => boolean;
  pick: (device: CastDeviceInfo, start: HandoffStart) => Promise<void>;
  snapRef: RefObject<PlayerSnapshot>;
}): CastHandoff {
  const latest = useRef(params);
  latest.current = params;
  const turnRef = useRef(0);
  const deviceRef = useRef<CastDeviceInfo | null>(null);
  const [next, setNext] = useState<{
    device: CastDeviceInfo;
    startSec: number;
    turn: number;
  } | null>(null);

  // Run after the render that brought the new video, so the pick sees that one.
  useEffect(() => {
    if (!next) return;
    const isCurrent = () => turnRef.current === next.turn;
    void (async () => {
      // The TV follows the sound track chosen here, which is known a moment after the load.
      const until = Date.now() + TRACKS_WAIT_MS;
      while (
        isCurrent() &&
        !latest.current.snapRef.current.audioTracks.length &&
        Date.now() < until
      ) {
        await wait(100);
      }
      if (!isCurrent()) return;
      try {
        await latest.current.pick(next.device, { startSec: next.startSec, isCurrent });
      } finally {
        if (isCurrent()) deviceRef.current = null;
      }
    })().catch((error) => console.warn("[cast] the next video did not reach the TV", error));
  }, [next]);

  useEffect(
    () => () => {
      ++turnRef.current;
    },
    [],
  );

  return useMemo(
    () => ({
      begin: () => {
        deviceRef.current = latest.current.leaveForNext() ?? deviceRef.current;
        ++turnRef.current;
        return deviceRef.current != null;
      },
      ready: (startSec) => {
        const device = deviceRef.current;
        if (device) setNext({ device, startSec, turn: turnRef.current });
      },
      drop: () => {
        deviceRef.current = null;
        ++turnRef.current;
      },
      busy: () => deviceRef.current != null || latest.current.isVideoCasting(),
    }),
    [],
  );
}
