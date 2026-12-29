import { useEffect, useMemo, useRef, useState } from "react";
import { getEpgOverride } from "@/lib/iptv/epg-map";
import { computeTvgIdCounts, epgProgramsForChannel, programsById } from "@/lib/iptv/epg-resolver";
import { guideKey } from "@/lib/iptv/xtream-short-epg";
import {
  forChild,
  gather,
  indexKinds,
  keepLead,
  kindRows,
  needsCountry,
  pickLead,
  playing,
  startingSoon,
  type KindRow,
  type Playing,
  type Soon,
} from "@/lib/iptv/on-now";
import type { EpgIndex, IptvChannel } from "@/lib/iptv/types";
import { useGuideRows } from "../hooks/use-guide-rows";

const TOP = 4;
const BESIDE = 5;
const SOON = 5;
/** How long the top waits for the guide before it shows a channel instead. */
const PATIENCE_MS = 6_000;

export type OnNow = {
  top: Playing[];
  beside: Playing[];
  soon: Soon[];
  rows: KindRow[];
  names: ReadonlySet<string>;
  /** The guide is on its way, so the top keeps its place free. */
  waiting: boolean;
};

export function useOnNow(params: {
  channels: IptvChannel[];
  epg: EpgIndex | null;
  guideLoading: boolean;
  nowMs: number;
  child: boolean;
  mine: IptvChannel[];
}): OnNow {
  const { channels, epg, guideLoading, nowMs, child, mine } = params;
  // Everything about the whole list is done here, once for a list and once for a guide.
  const index = useMemo(() => indexKinds(channels), [channels]);
  const counts = useMemo(() => computeTvgIdCounts(channels), [channels]);
  const pool = useMemo(
    () =>
      gather({
        index,
        mine,
        hasGuide: (channel) =>
          !!epg &&
          !getEpgOverride(channel.id) &&
          !!channel.tvgId &&
          !!programsById(epg, guideKey(channel))?.length,
        programmesOf: (channel) => epgProgramsForChannel(channel, epg, counts),
      }),
    [index, mine, epg, counts],
  );
  // An account without a full guide is asked about these.
  const asked = useMemo(() => pool.slice(0, 120).map((item) => item.channel), [pool]);
  useGuideRows(asked, true);

  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    const timer = window.setTimeout(() => setLate(true), PATIENCE_MS);
    return () => window.clearTimeout(timer);
  }, [channels]);

  const before = useRef<Playing[]>([]);
  return useMemo(() => {
    const all = pool.map((item) => playing(item, nowMs));
    const items = child ? forChild(all) : all;
    const lead = keepLead(before.current, pickLead(items, nowMs, TOP + BESIDE), items);
    const waiting = guideLoading && !late && !lead.some((item) => item.current);
    before.current = waiting ? [] : lead;
    return {
      top: lead.slice(0, TOP),
      beside: lead.length > TOP ? lead.slice(TOP) : lead.slice(1),
      soon: startingSoon(items, nowMs, SOON),
      rows: kindRows(items),
      names: needsCountry(pool),
      waiting,
    };
  }, [pool, nowMs, child, guideLoading, late]);
}
