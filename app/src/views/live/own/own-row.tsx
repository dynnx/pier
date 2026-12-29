import { useMemo } from "react";
import { Row } from "@/components/row";
import { useT } from "@/lib/i18n";
import type { EpgIndex, IptvChannel } from "@/lib/iptv/types";
import { GuideCard } from "../live-home/guide-card";
import { buildNowItem } from "../live-home/use-live-home";

const NO_COUNTS: ReadonlyMap<string, number> = new Map();

/** The own channels with what is on, for the pages that are not a list of all channels. */
export function OwnRow({
  channels,
  epg,
  nowMs,
  onPlay,
}: {
  channels: IptvChannel[];
  epg: EpgIndex | null;
  nowMs: number;
  onPlay: (channel: IptvChannel) => void;
}) {
  const t = useT();
  const items = useMemo(
    () => channels.map((channel) => buildNowItem(channel, epg, NO_COUNTS, nowMs)),
    [channels, epg, nowMs],
  );
  if (items.length === 0) return null;
  return (
    <div className="on-rows">
      <Row title={t("My channels")} shape="cta" min={344} scrollKey="live:own-channels">
        {items.map((item) => (
          <GuideCard key={item.channel.id} item={item} nowMs={nowMs} onPlay={onPlay} />
        ))}
      </Row>
    </div>
  );
}
