import { memo, useState } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { channelLabel, type ChannelLabel } from "@/lib/iptv/on-now";
import { stripCountryPrefix } from "@/lib/iptv/country-detect";
import type { EpgProgram, IptvChannel } from "@/lib/iptv/types";
import { clock, fmtLeft } from "./now-format";
import { Sign } from "./sign";
import "./on-now.css";

export type CardItem = {
  channel: IptvChannel;
  label?: ChannelLabel;
  current: EpgProgram | null;
  next: EpgProgram | null;
  progress: number | null;
};

/** "ESPN", its country only where two would read the same, and the quality in small. */
export function ChannelName({ label, country }: { label: ChannelLabel; country?: boolean }) {
  const place = country ? label.country?.name : null;
  return (
    <span className="on-channel">
      <bdi>{label.name}</bdi>
      {place && <span>{place}</span>}
      {!place && label.quality && <small>{label.quality}</small>}
    </span>
  );
}

export function Bar({ progress }: { progress: number }) {
  return (
    <span className="on-bar" aria-hidden="true">
      <i style={{ transform: `scaleX(${progress})` }} />
    </span>
  );
}

/** One channel: what is on, how far it is, and what follows. */
export const GuideCard = memo(function GuideCard({
  item,
  nowMs,
  country = false,
  picture: known = null,
  onPlay,
}: {
  item: CardItem;
  nowMs: number;
  country?: boolean;
  /** For a channel that is one title around the clock. */
  picture?: string | null;
  onPlay: (ch: IptvChannel) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const { channel, current, next, progress } = item;
  const label = item.label ?? channelLabel(channel);
  const [failed, setFailed] = useState<string | null>(null);
  const wanted = current?.iconUrl ?? known;
  const picture = wanted && failed !== wanted ? wanted : null;
  const left = current && progress !== null ? fmtLeft(current.endMs, nowMs, t) : null;
  return (
    <button
      type="button"
      data-art={wanted || channel.logo || ""}
      onClick={() => onPlay(channel)}
      title={current ? `${current.title}\n${channel.name}` : channel.name}
      className="on-card"
    >
      <span className="on-card-picture" data-photo={picture ? "" : undefined}>
        {picture ? (
          <img
            src={picture}
            alt=""
            draggable={false}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(picture)}
          />
        ) : (
          <Sign channel={channel} name={label.name} />
        )}
      </span>
      <span className="on-card-text">
        {current ? (
          <>
            <strong>
              <bdi>{current.title}</bdi>
            </strong>
            <ChannelName label={label} country={country} />
            <span className="on-card-time">
              {progress !== null && <Bar progress={progress} />}
              {left && <small>{left}</small>}
            </span>
          </>
        ) : (
          <>
            <strong>
              <ChannelName label={label} country={country} />
            </strong>
            {channel.group && (
              <span className="on-channel">
                <bdi>{stripCountryPrefix(channel.group)}</bdi>
              </span>
            )}
          </>
        )}
        {next && (
          <span className="on-card-next">
            <time>{clock(next.startMs, locale)}</time> <bdi>{next.title}</bdi>
          </span>
        )}
      </span>
    </button>
  );
});
