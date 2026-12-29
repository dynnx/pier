import { useEffect, useState } from "react";
import { setGuideRows } from "@/lib/iptv/xtream-short-epg";
import type { IptvChannel } from "@/lib/iptv/types";

/**
 * Tells an account without a full guide which channels are on screen, so that it asks for those.
 * A page that shows more than fits on the screen is `behind`: the rows in view come first.
 */
export function useGuideRows(channels: IptvChannel[], behind = false): void {
  const [view] = useState(() => Symbol("guide rows"));
  useEffect(() => setGuideRows(view, channels, behind), [view, channels, behind]);
  useEffect(() => () => setGuideRows(view, null), [view]);
}
