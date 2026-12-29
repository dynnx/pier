import { CastTime, type CastSource } from "@/lib/cast-time";
import { pageCastSource } from "@/lib/page-cast";
import { castCenter } from "@/lib/tv-cast/guard";

/** Pier on a television casts with its own center, everything else with the player's. */
function source(): CastSource {
  const center = castCenter();
  if (!center) return pageCastSource;
  return {
    read: () => {
      const { device, media, position, duration, state } = center.read();
      if (!device || !media) return null;
      return { device, media, position, duration, playing: state !== "paused", word: center.word };
    },
    lost: () => center.lost,
    rejoin: async (media, device) => (device ? center.rejoin(media, device) : false),
    stop: () => center.stop(),
  };
}

let time: CastTime | null = null;

export function castTime(): CastTime {
  time ??= new CastTime(source());
  return time;
}
