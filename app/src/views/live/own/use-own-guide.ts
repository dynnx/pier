import { useCallback, useMemo } from "react";
import { useT } from "@/lib/i18n";
import { FAVORITES_GROUP_KEY } from "@/lib/iptv/favorites";
import type { EpgIndex, IptvChannel } from "@/lib/iptv/types";
import { metaOf, toGuideChannel, withOwnChannels } from "@/lib/own-channels/guide";
import type { OwnChannel, OwnItem } from "@/lib/own-channels/schedule";
import { useOwnChannels } from "@/lib/own-channels/store";
import { useKidTitles } from "@/lib/use-kids-rating";

const HOUR = 3_600_000;
const NONE: OwnChannel[] = [];

const itemsOf = (channel: OwnChannel): OwnItem[] =>
  channel.lineups.flatMap((lineup) => lineup.items);

/** The own channels this profile may see: a child's never lists one with a title that is too old. */
export function useShownOwn(): OwnChannel[] {
  const all = useOwnChannels();
  const metas = useMemo(
    () => [...new Map(all.flatMap(itemsOf).map((item) => [item.i, metaOf(item)])).values()],
    [all],
  );
  const fit = useKidTitles(metas);
  return useMemo(() => {
    if (!fit) return NONE;
    if (fit.length === metas.length) return all;
    const ids = new Set(fit.map((meta) => meta.id));
    return all.filter((channel) => itemsOf(channel).every((item) => ids.has(item.i)));
  }, [all, fit, metas]);
}

/** The own channels as rows of the guide, and the guide with what runs on them. */
export function useOwnGuide(
  epg: EpgIndex | null,
  nowMs: number,
): {
  channels: IptvChannel[];
  epg: EpgIndex | null;
  /** Those that belong in this category with this search. */
  shown: (group: string | null, query: string) => IptvChannel[];
} {
  const t = useT();
  const own = useShownOwn();
  const group = t("My channels");
  const channels = useMemo(
    () => own.map((channel) => toGuideChannel(channel, group)),
    [own, group],
  );
  const hour = Math.floor(nowMs / HOUR) * HOUR;
  const withOwn = useMemo(() => withOwnChannels(epg, own, hour), [epg, own, hour]);
  const shown = useCallback(
    (inGroup: string | null, query: string) => {
      if (inGroup !== null && inGroup !== FAVORITES_GROUP_KEY) return [];
      const wanted = query.trim().toLowerCase();
      if (!wanted) return channels;
      return channels.filter((_, at) =>
        [own[at].name, ...itemsOf(own[at]).map((item) => item.n)].some((name) =>
          name.toLowerCase().includes(wanted),
        ),
      );
    },
    [channels, own],
  );
  return { channels, epg: withOwn, shown };
}
