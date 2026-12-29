import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Row } from "@/components/row";
import { useT } from "@/lib/i18n";
import { computeTvgIdCounts, epgProgramsForChannel } from "@/lib/iptv/epg-resolver";
import {
  KIND_NAMES,
  channelKind,
  channelLabel,
  needsCountry,
  onceEach,
  playing,
  type Kind,
  type Listed,
  type Playing,
} from "@/lib/iptv/on-now";
import { useProfiles } from "@/lib/profiles";
import type { EpgIndex, IptvChannel } from "@/lib/iptv/types";
import { isHydratableChannel } from "@/lib/iptv/channel-hydration";
import { flagUrl } from "@/lib/iptv/country-detect";
import { clearCountries, toggleCountry, useCountryPrefs } from "@/lib/iptv/country-prefs";
import { useFavorites } from "@/lib/iptv/favorites";
import { DEFAULT_SPORTS_LEAGUES, LEAGUES } from "@/lib/sports/espn";
import { shownSportsLeagues } from "@/lib/sports/personalization";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { useChannelHydration } from "./hooks/use-channel-hydration";
import { CountryBar } from "./live-home/country-bar";
import { SportsMarquee } from "./live-home/sports/sports-marquee";
import { GuideCard } from "./live-home/guide-card";
import { SoonLine } from "./live-home/soon-line";
import { AlsoOn, TopPanel } from "./live-home/top-panel";
import { useOnNow } from "./live-home/use-on-now";
import { OwnRow } from "./own/own-row";
import { useStudioSports } from "./studio/use-studio-sports";
import { hydrationKey, useLiveHome, type ChannelRail } from "./live-home/use-live-home";
import "@/views/sports/today/today.css";
import "./live-home/on-now.css";

const NO_CHANNELS: IptvChannel[] = [];

/** The theme rows that show the same channels as a row of programmes. */
const THEME_KIND: Record<string, Kind> = {
  "theme:sports": "sports",
  "theme:movies": "movies",
  "theme:entertainment": "shows",
  "theme:docs": "docs",
  "theme:kids": "kids",
  "theme:news": "news",
  "theme:music": "music",
};

export function LiveHome({
  own,
  channels,
  epg,
  guideLoading = false,
  nowMs,
  sourceId,
  region,
  favorites,
  onPlay,
  onOpenCategory,
}: {
  /** The channels the person made. */
  own: IptvChannel[];
  channels: IptvChannel[];
  epg: EpgIndex | null;
  /** The guide is still being read. */
  guideLoading?: boolean;
  nowMs: number;
  sourceId: string;
  region: string;
  favorites: ReturnType<typeof useFavorites>;
  onPlay: (ch: IptvChannel) => void;
  onOpenCategory: (group: string) => void;
}) {
  const t = useT();
  const { openMatchDetail } = useView();
  const child = !!useProfiles().activeProfile?.kid;
  // The rows of channels do not change with the time, so they are not built again for it.
  const { rails, categoryRails, countries } = useLiveHome({
    channels,
    epg,
    nowMs: 0,
    sourceId,
    region,
    favorites,
  });
  const ids = useMemo(() => new Set(channels.map((channel) => channel.id)), [channels]);
  const favs = rails.find((rail) => rail.key === "fav")?.channels ?? NO_CHANNELS;
  const recent = rails.find((rail) => rail.key === "recent")?.channels ?? NO_CHANNELS;
  const mine = useMemo(
    () => [...favs, ...recent].filter((channel) => ids.has(channel.id)),
    [favs, recent, ids],
  );
  const { top, beside, soon, rows, names, waiting } = useOnNow({
    channels,
    epg,
    guideLoading,
    nowMs,
    child,
    mine,
  });
  const countryPrefs = useCountryPrefs(sourceId);
  const tvgCounts = useMemo(() => computeTvgIdCounts(channels), [channels]);
  const { settings, update } = useSettings();
  const userSportsLeagues = settings.sportsLeagues?.length
    ? settings.sportsLeagues
    : DEFAULT_SPORTS_LEAGUES;
  const shownLeagues = useMemo(
    () => shownSportsLeagues(userSportsLeagues, settings.sportsMainSports),
    [userSportsLeagues, settings.sportsMainSports],
  );

  const saveSportsLeagues = (keys: string[]) => {
    update({ sportsLeagues: keys });
  };

  const [sportsLeague, setSportsLeague] = useState<string>(() => {
    try {
      return localStorage.getItem("harbor.sports.league") || "all";
    } catch {
      return "all";
    }
  });
  const pickLeague = (k: string) => {
    setSportsLeague(k);
    try {
      localStorage.setItem("harbor.sports.league", k);
    } catch {}
  };
  const sportsLeagues = useMemo(
    () => (sportsLeague === "all" ? shownLeagues : [sportsLeague]),
    [sportsLeague, shownLeagues],
  );
  const sports = useStudioSports({ enabled: true, leagues: sportsLeagues });

  const pictures = useChannelHydration(
    useMemo(
      () => [
        ...new Set(
          top.filter((item) => isHydratableChannel(item.channel)).map((item) => hydrationKey(item)),
        ),
      ],
      [top],
    ),
  );

  const shownKinds = new Set(rows.map((row) => row.kind));
  const railProps = { sourceId, epg, nowMs, tvgCounts, onPlay, onOpenCategory };
  // A group called "Movies" does not get a second row under "Movies": that row's title opens it.
  const kindNamed = new Map(rows.map((row) => [t(KIND_NAMES[row.kind]).toLowerCase(), row.kind]));
  for (const row of rows) kindNamed.set(KIND_NAMES[row.kind].toLowerCase(), row.kind);
  const groupOf = new Map<Kind, string>();
  const lowerRails = categoryRails.filter((rail) => {
    if (shownKinds.has(THEME_KIND[rail.key])) return false;
    const kind = rail.group && !rail.flagCode && kindNamed.get(rail.title.trim().toLowerCase());
    if (!kind || groupOf.has(kind)) return true;
    groupOf.set(kind, rail.group!);
    return false;
  });
  const kindRowList = child ? [...rows].sort((a) => (a.kind === "kids" ? -1 : 0)) : rows;

  return (
    <div className="on-page pb-12">
      <div className="sn-page">
        {waiting ? (
          <TopWaiting />
        ) : (
          top.length > 0 && (
            <div className="sn-top" data-alone={beside.length === 0 ? "" : undefined}>
              <TopPanel
                items={top}
                nowMs={nowMs}
                names={names}
                pictureOf={(item) => pictures.get(hydrationKey(item)) ?? null}
                onPlay={onPlay}
              />
              {beside.length > 0 && (
                <AlsoOn items={beside} nowMs={nowMs} names={names} onPlay={onPlay} />
              )}
            </div>
          )
        )}
        {!waiting && <SoonLine soon={soon} nowMs={nowMs} names={names} onPlay={onPlay} />}
        <SportsMarquee
          games={sports.games}
          loading={sports.loading}
          nowMs={nowMs}
          leagues={LEAGUES}
          selected={sportsLeague}
          selectedLeagues={userSportsLeagues}
          shownLeagues={shownLeagues}
          onLeague={pickLeague}
          onLeaguesChange={saveSportsLeagues}
          onSelect={openMatchDetail}
        />
      </div>
      <div className="on-rows">
        {kindRowList.map((row) => (
          <Row
            key={row.kind}
            title={
              <GroupTitle
                title={t(KIND_NAMES[row.kind])}
                group={groupOf.get(row.kind) ?? null}
                onOpen={onOpenCategory}
              />
            }
            shape="cta"
            min={344}
            scrollKey={`live-home:${sourceId}:on:${row.kind}`}
          >
            {row.items.map((item) => (
              <GuideCard
                key={item.channel.id}
                item={item}
                nowMs={nowMs}
                country={names.has(item.label.name)}
                onPlay={onPlay}
              />
            ))}
          </Row>
        ))}
        <OwnRow channels={own} epg={epg} nowMs={nowMs} onPlay={onPlay} />
        {rails.map((rail) => (
          <RailRow key={rail.key} rail={rail} {...railProps} />
        ))}
        <CountryBar
          countries={countries}
          selected={countryPrefs.selected}
          onToggle={(code) => toggleCountry(sourceId, code)}
          onClear={() => clearCountries(sourceId)}
        />
        {lowerRails.map((rail) => (
          <LazyRail key={rail.key}>
            <RailRow rail={rail} {...railProps} />
          </LazyRail>
        ))}
      </div>
    </div>
  );
}

/** Holds the place of the top while the guide is read, so nothing moves when it is there. */
function TopWaiting() {
  const t = useT();
  return (
    <>
      <div className="sn-top" aria-busy="true" aria-label={t("Loading")}>
        <div className="on-wait on-wait-panel" />
        <div className="sn-side" aria-hidden="true">
          <header>
            <h2>{t("Also on now")}</h2>
          </header>
          <ul>
            {[0, 1, 2, 3, 4].map((n) => (
              <li key={n} className="on-wait-line">
                <i className="on-wait" />
                <span>
                  <i className="on-wait" />
                  <i className="on-wait" />
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <section className="sn-time on-soon" aria-hidden="true">
        <header>
          <h2>{t("Starting soon")}</h2>
        </header>
        <ul>
          {[0, 1, 2, 3, 4].map((n) => (
            <li key={n} className="on-wait-soon">
              <i className="on-wait" />
              <i className="on-wait" />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function LazyRail({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (show) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (e) => {
        if (e[0]?.isIntersecting) setShow(true);
      },
      { rootMargin: "700px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [show]);
  return (
    <div ref={ref} style={show ? undefined : { minHeight: 250 }}>
      {show ? children : null}
    </div>
  );
}

function RailRow({
  rail,
  sourceId,
  epg,
  nowMs,
  tvgCounts,
  onPlay,
  onOpenCategory,
}: {
  rail: ChannelRail;
  sourceId: string;
  epg: EpgIndex | null;
  nowMs: number;
  tvgCounts: Map<string, number>;
  onPlay: (ch: IptvChannel) => void;
  onOpenCategory: (group: string) => void;
}) {
  const own = rail.key === "recent" || rail.key === "fav";
  const listed = useMemo(() => {
    const list = rail.channels.map((channel): Listed => ({
      channel,
      label: channelLabel(channel),
      kind: channelKind(channel),
      mine: own,
      programmes: epgProgramsForChannel(channel, epg, tvgCounts) ?? [],
    }));
    if (own) return list;
    // The same channel in three qualities is one card; those with a guide come first.
    const once = onceEach(list);
    return [
      ...once.filter((item) => item.programmes.length),
      ...once.filter((item) => !item.programmes.length),
    ];
  }, [rail.channels, epg, tvgCounts, own]);
  const names = useMemo(() => needsCountry(listed), [listed]);
  const items = useMemo<Playing[]>(
    () => listed.map((item) => playing(item, nowMs)),
    [listed, nowMs],
  );
  const hydrations = useChannelHydration(
    useMemo(() => {
      const set = new Set<string>();
      for (const it of items.slice(0, 14))
        if (isHydratableChannel(it.channel)) set.add(hydrationKey(it));
      return [...set];
    }, [items]),
  );
  const title = (
    <GroupTitle
      title={rail.title}
      group={rail.group}
      flagCode={rail.flagCode}
      onOpen={onOpenCategory}
    />
  );
  return (
    <Row title={title} shape="cta" min={344} scrollKey={`live-home:${sourceId}:${rail.key}`}>
      {items.map((it) => (
        <GuideCard
          key={it.channel.id}
          item={it}
          nowMs={nowMs}
          country={names.has(it.label.name)}
          picture={hydrations.get(hydrationKey(it))?.background ?? null}
          onPlay={onPlay}
        />
      ))}
    </Row>
  );
}

/** The name of a row. Where it stands for a group of channels, it opens that group. */
function GroupTitle({
  title,
  group,
  flagCode,
  onOpen,
}: {
  title: string;
  group: string | null;
  flagCode?: string;
  onOpen: (group: string) => void;
}) {
  if (!group) return <>{title}</>;
  return (
    <button
      type="button"
      onClick={() => onOpen(group)}
      className="group/see inline-flex items-center gap-2 text-ink transition-colors hover:text-ink-muted"
    >
      {flagCode && <RailFlag code={flagCode} />}
      <span dir="auto">{title}</span>
      <ChevronRight
        size={18}
        strokeWidth={2.4}
        className="dir-icon text-ink-subtle transition-transform duration-200 group-hover/see:translate-x-0.5 rtl:group-hover/see:-translate-x-0.5"
      />
    </button>
  );
}

function RailFlag({ code }: { code: string }) {
  const [err, setErr] = useState(false);
  const url = flagUrl(code);
  if (!url || err) return null;
  return (
    <img
      src={url}
      alt=""
      draggable={false}
      onError={() => setErr(true)}
      className="h-4 w-[26px] rounded-[3px] object-cover ring-1 ring-black/25"
    />
  );
}
