import type { Settings } from "@/lib/settings/types";
import { isLocalUrl } from "@/lib/player/local-url";
import { torrentHashInUrl } from "@/lib/torrent/stremio-stream";
import { hasDebridMarker } from "./cached";
import { originOf, type Said } from "./source-origin";

/**
 * The section a source stands in, the one answer for every list and every choice. Usenet stands
 * with the torrents: both are files that a service fetches. What does not say where it is from
 * stands there too, marked as such, and never under online.
 */
export function sourceKind(s: Said) {
  return originOf(s) === "online" ? ("online" as const) : ("torrents" as const);
}

/**
 * What the switches "torrents" and "online" go by. All that is a torrent goes with the first. A
 * plain link that does not say where it is from is no torrent for certain, so it goes with online.
 */
export function switchKind(s: Said) {
  const origin = originOf(s);
  return origin === "torrent" ||
    origin === "usenet" ||
    s.infoHash ||
    torrentHashInUrl(s.url ?? undefined) ||
    hasDebridMarker(s)
    ? ("torrents" as const)
    : ("online" as const);
}

/**
 * The section a source is in on the tab `tab` of a page. Online holds only what is truly online.
 * With torrents switched off, the unsure ones that may play are under All, marked as such, and
 * play there. With only online left there are no tabs: its one list holds them too.
 */
export const sectionOf = (
  s: Said,
  off: readonly string[],
  tab: "all" | "local" | "torrents" | "online",
): "torrents" | "online" =>
  off.includes("torrents") && (tab !== "online" || off.includes("local"))
    ? switchKind(s)
    : sourceKind(s);

/** The kinds that are switched on, first choice first. With none left, all of them. */
export function kindsOn(settings: Pick<Settings, "animeSourceOrder" | "animeSourcesOff">) {
  const every = ["local", "torrents", "online"] as const;
  // Settings can come from an older or a broken save.
  const order = Array.isArray(settings.animeSourceOrder) ? settings.animeSourceOrder : [];
  const off = Array.isArray(settings.animeSourcesOff) ? settings.animeSourcesOff : [];
  const inOrder = [...new Set([...order, ...every])].filter((k) => every.includes(k));
  const on = inOrder.filter((k) => !off.includes(k));
  return on.length ? on : inOrder;
}

type KindSettings = Partial<
  Pick<Settings, "animeSourceOrder" | "animeSourcesOff" | "animeSourceSwitch">
>;
/**
 * The kinds switched off under "Where titles play from". They play nowhere: not on the page, not
 * as the next episode, not on resuming. Without the choice of source there are no such switches.
 */
export function kindsOff(settings: KindSettings): ("local" | "torrents" | "online")[] {
  if (settings.animeSourceSwitch === false) return [];
  const on = kindsOn(settings as Settings);
  return (["local", "torrents", "online"] as const).filter((k) => !on.includes(k));
}
export const localOff = (settings: KindSettings): boolean => kindsOff(settings).includes("local");

/**
 * Whether going on to another episode passes by the files on this device. Somebody who watches one
 * of those chose them, so there the next file follows.
 */
export const skipsLocalAfter = (url: string | undefined, settings: KindSettings): boolean =>
  localOff(settings) && !isLocalUrl(url ?? "");

/** What played last, about to be opened again by its saved address. */
export const playedKindOff = (
  src: { url: string; streamRef?: Said; homeServer?: unknown; isLive?: boolean },
  settings: KindSettings,
): boolean =>
  !src.homeServer &&
  !src.isLive &&
  !isLocalUrl(src.url) &&
  kindsOff(settings).includes(switchKind({ ...src.streamRef, url: src.url }));

/** Channels and broadcasts are no titles: the switches do not count for them. */
export const isLiveType = (type: string | undefined): boolean =>
  /^(tv|channels?|events?|sports?)$/i.test(type ?? "");
