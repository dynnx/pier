import { useEffect, useState } from "react";
import type { PlayerBridge } from "@/lib/player/bridge";
import { readMpvSubtitleSpeed } from "@/lib/player/mpv-properties";

const LOOK_AGAIN_MS = 2000;

/** How much faster than written the shown subtitles run: their FPS setting and Subling's fitting. */
export function useSubtitleSpeed(open: boolean, bridge: PlayerBridge | null): number {
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    if (!open || bridge?.capabilities?.().engine !== "mpv") {
      setSpeed(1);
      return;
    }
    let stopped = false;
    const look = () => void readMpvSubtitleSpeed().then((now) => !stopped && setSpeed(now));
    look();
    const timer = setInterval(look, LOOK_AGAIN_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [open, bridge]);
  return speed;
}
