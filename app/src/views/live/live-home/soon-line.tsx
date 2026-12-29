import { useT, useUiLanguage } from "@/lib/i18n";
import type { Soon } from "@/lib/iptv/on-now";
import type { IptvChannel } from "@/lib/iptv/types";
import { until } from "@/lib/sports/today-page";
import { ChannelName } from "./guide-card";
import { clock } from "./now-format";

/** What begins within the hour, in the order it begins. */
export function SoonLine({
  soon,
  nowMs,
  names,
  onPlay,
}: {
  soon: Soon[];
  nowMs: number;
  names: ReadonlySet<string>;
  onPlay: (channel: IptvChannel) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  if (!soon.length) return null;
  return (
    <section className="sn-time on-soon">
      <header>
        <h2>{t("Starting soon")}</h2>
      </header>
      <ul>
        {soon.map(({ item, programme }) => (
          <li key={item.channel.id}>
            <button type="button" title={programme.title} onClick={() => onPlay(item.channel)}>
              <small>
                <time>{clock(programme.startMs, locale)}</time>
                <span>{until(programme.startMs, nowMs, locale)}</span>
              </small>
              <strong>
                <bdi>{programme.title}</bdi>
              </strong>
              <ChannelName label={item.label} country={names.has(item.label.name)} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
