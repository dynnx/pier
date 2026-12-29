import { useEffect, useMemo, useSyncExternalStore } from "react";
import { shortGuideOf } from "@/lib/iptv/xtream-short-epg";
import { credsFromSource } from "@/lib/iptv/ingest/xtream-creds";
import type { EpgIndex, IptvPlaylistSource } from "@/lib/iptv/types";

const never = () => () => {};
const nothing = () => null;

/**
 * The guide, or for an Xtream account that has none what the account says about each channel on
 * screen (see `useGuideRows`). It asks only while the page is open.
 */
export function useXtreamEpgFallback(
  source: IptvPlaylistSource | null,
  active: boolean,
  base: EpgIndex | null,
): EpgIndex | null {
  const guide = useMemo(() => {
    const creds = source?.kind === "xtream" && source.xtream ? credsFromSource(source) : null;
    return source && creds ? shortGuideOf(source.id, creds) : null;
  }, [source]);
  const baseEmpty = !base || base.byChannel.size === 0;
  const running = baseEmpty && active;
  useEffect(() => (running ? guide?.run() : undefined), [guide, running]);
  const short = useSyncExternalStore(guide?.subscribe ?? never, guide?.current ?? nothing, nothing);
  return baseEmpty && short ? short : base;
}
