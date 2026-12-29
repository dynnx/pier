import { memo, useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { useUiLanguage } from "@/lib/i18n";
import { KIND_NAMES, type KindRow, type Playing, type Soon } from "@/lib/iptv/on-now";
import type { EpgIndex, EpgProgram, IptvChannel } from "@/lib/iptv/types";
import { useProfiles } from "@/lib/profiles";
import { until } from "@/lib/sports/today-page";
import { clock } from "@/views/live/live-home/now-format";
import { useOnNow } from "@/views/live/live-home/use-on-now";
import { buildNowItem, type NowItem } from "@/views/live/live-home/use-live-home";
import { useBpT } from "./bp-i18n";
import { BP_LIVE_TRACK, BpGuideCell, BpGuideCellSkeleton } from "./bp-live-cell";
import { BpRowHeader } from "./bp-row-header";
import { useBoundaryClock, useBpLiveArt, type BpLive } from "./use-bp-live";

/** A channel of the list with what is known about it, or one the person made. */
type Shown = Playing | NowItem;
type Play = (channel: IptvChannel, program: EpgProgram | null) => void;

const NO_CHANNELS: IptvChannel[] = [];
const NO_COUNTS: ReadonlyMap<string, number> = new Map();
/** Rows and cards beyond these are built when the ring comes near them: the sticks are slow. */
const ROWS_AHEAD = 2;
const CARDS = 7;
const CARDS_AHEAD = 4;
const PICTURES = 9;

/** The name as a person says it, with its country only where two would read the same. */
function named(item: Shown, names: ReadonlySet<string>): NowItem {
  if (!("label" in item)) return item;
  const { label, channel } = item;
  const country = names.has(label.name) ? label.country?.name : null;
  return {
    ...item,
    channel: { ...channel, name: country ? `${label.name} · ${country}` : label.name },
  };
}

/** Live TV, On now: the programmes that are on, by kind. The same choice as on the computer. */
export function BpOnNow({
  live,
  own,
  onPlay,
}: {
  live: BpLive;
  /** The channels the person made, and the guide with what runs on them. */
  own: { channels: IptvChannel[]; epg: EpgIndex | null };
  onPlay: Play;
}) {
  const t = useBpT();
  const child = !!useProfiles().activeProfile?.kid;
  const [nowMs, setBoundary] = useBoundaryClock();
  const favorites = live.rails.find((rail) => rail.key === "fav")?.channels ?? NO_CHANNELS;
  const recent = live.rails.find((rail) => rail.key === "recent")?.channels ?? NO_CHANNELS;
  const mine = useMemo(() => {
    const ids = new Set(live.channels.map((channel) => channel.id));
    return [...favorites, ...recent].filter((channel) => ids.has(channel.id));
  }, [favorites, recent, live.channels]);
  const { top, beside, soon, rows, names, waiting } = useOnNow({
    channels: live.channels,
    epg: live.epg,
    guideLoading: live.guideLoading,
    nowMs,
    child,
    mine,
  });
  const lead = useMemo(() => [...new Set([...top, ...beside])], [top, beside]);

  const made = useMemo(
    () => own.channels.map((channel) => buildNowItem(channel, own.epg, NO_COUNTS, nowMs)),
    [own.channels, own.epg, nowMs],
  );

  useEffect(() => {
    let next = Number.POSITIVE_INFINITY;
    const ends = [...lead, ...made, ...rows.flatMap((row) => row.items)].map(
      (item) => item.current?.endMs,
    );
    for (const at of [...ends, ...soon.map((one) => one.programme.startMs)])
      if (at && at > nowMs && at < next) next = at;
    setBoundary(next);
  }, [lead, made, rows, soon, nowMs, setBoundary]);

  const art = useBpLiveArt(lead, PICTURES);
  const kinds: KindRow[] = child
    ? [...rows].sort((a, b) => Number(b.kind === "kids") - Number(a.kind === "kids"))
    : rows;
  const cell = { sourceId: live.activeId, names, art, onPlay };
  const shown = [
    lead.length > 0 && {
      key: "lead",
      node: <NowRow id="lead" title={t("On now")} items={lead} autofocus {...cell} />,
    },
    made.length > 0 && {
      key: "own",
      node: (
        <NowRow
          id="own"
          title={t("My channels")}
          items={made}
          autofocus={lead.length === 0}
          {...cell}
        />
      ),
    },
    soon.length > 0 && {
      key: "soon",
      node: <SoonRow soon={soon} nowMs={nowMs} names={names} onPlay={onPlay} />,
    },
    ...kinds.map((row) => ({
      key: row.kind,
      node: <NowRow id={row.kind} title={t(KIND_NAMES[row.kind])} items={row.items} {...cell} />,
    })),
  ].filter((row): row is { key: string; node: ReactElement } => !!row);

  const [reach, setReach] = useState(ROWS_AHEAD);
  if (waiting) return <Waiting title={t("On now")} />;
  if (shown.length === 0)
    return (
      <p
        role="status"
        className="px-[var(--bp-gutter)] pt-[clamp(16px,2.4vh,32px)] text-[clamp(14.5px,2vh,22px)] text-ink-muted"
      >
        {t("No channels here")}
      </p>
    );
  return (
    <div
      data-bp-scroll-y
      data-bp-on-now
      onFocusCapture={(event) => {
        const at = event.target.closest<HTMLElement>("[data-bp-rail-row]")?.dataset.bpRailRow;
        if (at) setReach((was) => Math.max(was, Number(at) + ROWS_AHEAD));
      }}
      className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-[var(--bp-hint-h)] pt-[clamp(8px,1.4vh,18px)] [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div className="flex flex-col gap-[var(--bp-row-gap)]">
        {shown.map((row, at) => (
          <div key={row.key} data-bp-rail-row={at} className={at > reach ? "min-h-[260px]" : ""}>
            {at <= reach && row.node}
          </div>
        ))}
      </div>
    </div>
  );
}

const NowRow = memo(function NowRow({
  id,
  title,
  items,
  sourceId,
  names,
  art,
  autofocus,
  onPlay,
}: {
  id: string;
  title: string;
  items: Shown[];
  sourceId: string;
  names: ReadonlySet<string>;
  art: ReadonlyMap<string, string>;
  autofocus?: boolean;
  onPlay: Play;
}) {
  const [count, setCount] = useState(CARDS);
  return (
    <section data-bp-row data-bp-row-key={`on-now:${id}`} aria-label={title} className="relative">
      <BpRowHeader title={title} />
      <div data-bp-scroll-x className={BP_LIVE_TRACK}>
        {items.slice(0, count).map((item, at) => (
          <NowCard
            key={item.channel.id}
            item={item}
            names={names}
            sourceId={sourceId}
            row={id}
            at={at}
            art={art.get(item.channel.id) ?? item.current?.iconUrl ?? undefined}
            autofocus={autofocus && at === 0}
            onPlay={onPlay}
            onReach={setCount}
          />
        ))}
      </div>
    </section>
  );
});

const NowCard = memo(function NowCard({
  item,
  names,
  sourceId,
  row,
  at,
  art,
  autofocus,
  onPlay,
  onReach,
}: {
  item: Shown;
  names: ReadonlySet<string>;
  sourceId: string;
  row: string;
  at: number;
  art?: string;
  autofocus?: boolean;
  onPlay: Play;
  onReach: (grow: (was: number) => number) => void;
}) {
  const shown = useMemo(() => named(item, names), [item, names]);
  const onHot = useCallback(
    (hot: unknown) => {
      if (hot) onReach((was) => (at + CARDS_AHEAD >= was ? was + CARDS : was));
    },
    [at, onReach],
  );
  return (
    <BpGuideCell
      item={shown}
      sourceId={sourceId}
      restoreKey={`on-now:${row}:${item.channel.id}`}
      art={art}
      autofocus={autofocus}
      onHot={onHot}
      onPlay={() => onPlay(item.channel, item.current)}
    />
  );
});

/** What begins within the hour. Pressing one asks what pressing it in the guide asks. */
const SoonRow = memo(function SoonRow({
  soon,
  nowMs,
  names,
  onPlay,
}: {
  soon: Soon[];
  nowMs: number;
  names: ReadonlySet<string>;
  onPlay: Play;
}) {
  const t = useBpT();
  const locale = useUiLanguage();
  const title = t("Starting soon");
  return (
    <section data-bp-row data-bp-row-key="on-now:soon" aria-label={title} className="relative">
      <BpRowHeader title={title} />
      <div data-bp-scroll-x className={BP_LIVE_TRACK}>
        {soon.map(({ item, programme }) => (
          <button
            key={item.channel.id}
            type="button"
            data-bp-focusable
            data-bp-tile="wide"
            data-bp-restore-key={`on-now:soon:${item.channel.id}`}
            onClick={() => onPlay(item.channel, programme)}
            className="flex w-[clamp(260px,21vw,380px)] shrink-0 flex-col gap-[clamp(4px,0.6vh,9px)] rounded-[var(--bp-r-md)] bg-elevated p-[clamp(13px,1.2vw,22px)] text-start"
          >
            <span className="flex w-full items-baseline justify-between gap-3 text-[clamp(13px,1.6vh,18px)] font-medium text-ink-muted">
              <span className="tabular-nums">{clock(programme.startMs, locale)}</span>
              <span className="truncate">{until(programme.startMs, nowMs, locale)}</span>
            </span>
            <span
              dir="auto"
              className="line-clamp-2 min-h-[2.3em] text-[clamp(14.5px,2.05vh,24px)] font-semibold leading-[1.15] text-ink"
            >
              {programme.title}
            </span>
            <span
              dir="auto"
              className="w-full truncate text-[clamp(13px,1.6vh,18px)] text-ink-subtle"
            >
              {named(item, names).channel.name}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
});

function Waiting({ title }: { title: string }) {
  return (
    <div aria-busy="true" className="min-h-0 flex-1 overflow-hidden pt-[clamp(8px,1.4vh,18px)]">
      <BpRowHeader title={title} />
      <div aria-hidden className={BP_LIVE_TRACK}>
        {[0, 1, 2, 3].map((n) => (
          <BpGuideCellSkeleton key={n} />
        ))}
      </div>
    </div>
  );
}
