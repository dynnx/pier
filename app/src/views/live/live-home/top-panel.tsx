import { useEffect, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useT, useUiLanguage } from "@/lib/i18n";
import { KIND_NAMES, laterOn, type Playing } from "@/lib/iptv/on-now";
import type { IptvChannel } from "@/lib/iptv/types";
import { usePageVisible } from "@/lib/visibility";
import { MultiPlayer } from "@/views/multiview/multi-player";
import { Bar, ChannelName } from "./guide-card";
import { clock, fmtLeft } from "./now-format";
import { Sign } from "./sign";

const LATER = 8;

/** The programme on top: its picture or the channel itself, how long it runs, and what follows. */
export function TopPanel({
  items,
  nowMs,
  names,
  pictureOf,
  onPlay,
}: {
  items: Playing[];
  nowMs: number;
  /** Channels that need their country beside the name. */
  names: ReadonlySet<string>;
  pictureOf: (item: Playing) => Meta | null;
  onPlay: (channel: IptvChannel) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const visible = usePageVisible();
  const [picked, setPicked] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const at = Math.max(
    0,
    items.findIndex((item) => item.channel.id === picked),
  );
  const item = items[at];
  const id = item?.channel.id;
  useEffect(() => setPlaying(null), [id]);
  if (!item) return null;
  const { channel, label, current, progress } = item;
  const found = pictureOf(item);
  const art = [current?.iconUrl, found?.background].find((src) => src && !broken.has(src)) ?? null;
  const left = current && progress !== null ? fmtLeft(current.endMs, nowMs, t) : null;
  const later = laterOn(item, nowMs, LATER);
  const country = names.has(label.name);
  const live = playing === id;
  return (
    <section className="sn-panel on-panel">
      <div className="sn-panel-picture" data-plain={!art && !live ? "" : undefined}>
        {art && (
          <img
            key={art}
            className="on-art"
            src={art}
            alt=""
            draggable={false}
            fetchPriority="high"
            onError={() => setBroken((before) => new Set(before).add(art))}
          />
        )}
        {channel.url && visible && (
          <div className="on-art on-video" data-on={live ? "" : undefined}>
            <MultiPlayer
              key={channel.id}
              url={channel.url}
              muted
              cover
              maxHeight={720}
              onPlaying={() => setPlaying(channel.id)}
              onError={() => setPlaying(null)}
            />
          </div>
        )}
        <button
          type="button"
          className="sn-cover"
          tabIndex={-1}
          aria-label={t("Play {name}", { name: label.name })}
          onClick={() => onPlay(channel)}
        />
        <div className="sn-panel-top">
          <span className="sn-live">{t("Live")}</span>
          {item.shows !== "other" && <span>{t(KIND_NAMES[item.shows])}</span>}
          {items.length > 1 && (
            <span className="on-dots">
              {items.map((one, i) => (
                <button
                  key={one.channel.id}
                  type="button"
                  aria-label={t("Spotlight {n}", { n: i + 1 })}
                  aria-pressed={i === at}
                  onClick={() => setPicked(one.channel.id)}
                />
              ))}
            </span>
          )}
        </div>
        <div className="on-panel-sign">
          <Sign key={channel.id} channel={channel} name={label.name} />
        </div>
        <div className="sn-panel-foot">
          <div>
            <h2>
              <bdi>{current?.title ?? label.name}</bdi>
            </h2>
            {current?.description && (
              <p className="on-about">
                <bdi>{current.description}</bdi>
              </p>
            )}
            {current && (
              <p>
                <ChannelName label={label} country={country} />
              </p>
            )}
            {current && progress !== null && (
              <p className="on-run">
                <time>{clock(current.startMs, locale)}</time>
                <Bar progress={progress} />
                <time>{clock(current.endMs, locale)}</time>
                {left && <b>{left}</b>}
              </p>
            )}
            {!current && (country || label.quality) && (
              <p>
                <span className="on-channel">
                  {country && label.country && <span>{label.country.name}</span>}
                  {label.quality && <small>{label.quality}</small>}
                </span>
              </p>
            )}
          </div>
          <div className="sn-actions">
            <button type="button" className="sn-main" onClick={() => onPlay(channel)}>
              {t("Watch")}
            </button>
          </div>
        </div>
      </div>
      {later.length > 0 && (
        <div className="sn-aside on-later">
          <h3>{t("Next on {channel}", { channel: label.name })}</h3>
          <ul>
            {later.map((programme) => (
              <li key={programme.startMs} title={programme.title}>
                <time>{clock(programme.startMs, locale)}</time>
                <bdi>{programme.title}</bdi>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** What else is on, one line each. */
export function AlsoOn({
  items,
  nowMs,
  names,
  onPlay,
}: {
  items: Playing[];
  nowMs: number;
  names: ReadonlySet<string>;
  onPlay: (channel: IptvChannel) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  return (
    <section className="sn-side">
      <header>
        <h2>{t("Also on now")}</h2>
      </header>
      <ul>
        {items.map(({ channel, label, current, progress }) => (
          <li key={channel.id}>
            <button
              type="button"
              className="sn-line on-line"
              title={current ? `${current.title}\n${channel.name}` : channel.name}
              onClick={() => onPlay(channel)}
            >
              <Sign channel={channel} name={label.name} />
              <span className="sn-line-name">
                <strong>
                  <bdi>{current?.title ?? label.name}</bdi>
                </strong>
                {current ? (
                  <ChannelName label={label} country={names.has(label.name)} />
                ) : (
                  <span className="on-channel">
                    {label.country && names.has(label.name) && <span>{label.country.name}</span>}
                    {label.quality && <small>{label.quality}</small>}
                  </span>
                )}
              </span>
              {current && progress !== null && (
                <span className="on-line-left">
                  <span>{fmtLeft(current.endMs, nowMs, t) ?? clock(current.endMs, locale)}</span>
                  <Bar progress={progress} />
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
