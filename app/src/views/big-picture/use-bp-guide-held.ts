import { useState } from "react";
import { topChannels } from "@/lib/iptv/channel-stats";

type Held = { key: string; stars: ReadonlySet<string>; plays: ReadonlyMap<string, number> };

const take = (key: string, stars: ReadonlySet<string>): Held => ({
  key,
  stars,
  plays: new Map(topChannels(Infinity).map((stat) => [stat.id, stat.count])),
});

/**
 * The stars and the watch counts the guide is ordered by, as they were when this list was opened.
 * A star pressed now fills in at once, but its channel goes to the top the next time: moving it
 * under the ring put the ring on another channel, and a second press starred that one too.
 */
export function useBpGuideHeld(key: string, stars: ReadonlySet<string>): Held {
  const [held, setHeld] = useState(() => take(key, stars));
  if (held.key === key) return held;
  const next = take(key, stars);
  setHeld(next);
  return next;
}
