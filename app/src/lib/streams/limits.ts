import { isCached } from "./cached";
import { matchesCustomFilter, type CustomStreamFilter } from "./custom-filters";
import { rankAndPick } from "./scoring";
import { kindsOff, switchKind } from "./source-kinds";
import type { DebridSlug, ParsedStream, RankedPicker, Resolution, ScoredStream } from "./types";
import { isYoutubeRow, type Rejection } from "./trust";

export type QualityLimit = "any" | "4K" | "1080p" | "720p" | "480p";
export type SeasonPackChoice = "auto" | "allow" | "episodes" | "hide";

export const QUALITY_LIMITS: QualityLimit[] = ["any", "4K", "1080p", "720p", "480p"];
export const SEASON_PACK_CHOICES: SeasonPackChoice[] = ["auto", "allow", "episodes", "hide"];
/** In GB, 0 is no limit. */
export const SIZE_LIMITS = [0, 2, 5, 10, 15, 20, 30, 50, 80];

export type StreamLimits = {
  minQuality: QualityLimit;
  maxQuality: QualityLimit;
  hideCinema: boolean;
  seasonPacks: SeasonPackChoice;
  maxSizeGb: number;
  preferHdr: boolean;
  /** A child's saved filter. It counts even if nothing is left. */
  only?: CustomStreamFilter;
  /** The kinds switched off under "Where titles play from". */
  off?: ("torrents" | "online")[];
};

type LimitSettings = {
  streamMinQuality?: QualityLimit;
  streamMaxQuality?: QualityLimit;
  streamHideCinema?: boolean;
  streamSeasonPacks?: SeasonPackChoice;
  streamMaxSizeGb?: number;
  streamPreferHdr?: boolean;
} & Parameters<typeof kindsOff>[0];

const streamKindsOff = (settings: LimitSettings) =>
  kindsOff(settings).filter((k) => k !== "local") as ("torrents" | "online")[];

/** `only`: the saved filter that counts for the child who is watching. */
export function streamLimitsOf(
  settings: LimitSettings,
  only?: CustomStreamFilter | null,
): StreamLimits {
  const off = streamKindsOff(settings);
  return {
    minQuality: settings.streamMinQuality ?? "any",
    maxQuality: settings.streamMaxQuality ?? "any",
    hideCinema: settings.streamHideCinema === true,
    seasonPacks: settings.streamSeasonPacks ?? "auto",
    maxSizeGb: settings.streamMaxSizeGb ?? 0,
    preferHdr: settings.streamPreferHdr !== false,
    ...(only ? { only } : {}),
    ...(off.length ? { off } : {}),
  };
}

/** "Show all" lifts every limit, but a kind that is switched off stays off. */
export function streamLimitsShowingAll(settings: LimitSettings): StreamLimits | undefined {
  const off = streamKindsOff(settings);
  return off.length ? { ...streamLimitsOf({}), off } : undefined;
}

/** With nothing left to play: would there be something without the child's saved filter? */
export function childFilterHides(found: { rejected: Rejection[] } | null): boolean {
  return !!found?.rejected.some((one) => one.reason === "custom-filter");
}

/** Short text that changes whenever a limit does, for the cache of found sources. */
export function streamLimitsKey(limits: StreamLimits | undefined): string {
  return limits ? JSON.stringify(limits) : "off";
}

/** Could a limit be what hides a source? A kind that is switched off does not count: "Show all" leaves it off. */
export function streamLimitsHide(limits: StreamLimits): boolean {
  return (
    limits.minQuality !== "any" ||
    limits.maxQuality !== "any" ||
    limits.hideCinema ||
    limits.seasonPacks === "hide" ||
    limits.maxSizeGb > 0
  );
}

const RANK: Record<Resolution, number> = { SD: 0, "480p": 1, "720p": 2, "1080p": 3, "4K": 4 };
const CINEMA = new Set(["CAM", "TS", "HDTS", "TC"]);
const GIB = 1024 ** 3;

type Check = {
  hard?: boolean;
  everyRow?: boolean;
  reason: string;
  hides: (s: ParsedStream) => boolean;
};

function checksOf(limits: StreamLimits, episode: boolean): Check[] {
  const checks: Check[] = [];
  const { off } = limits;
  if (off?.length)
    checks.push({
      hard: true,
      everyRow: true,
      reason: "limit-kind",
      hides: (s) => off.includes(switchKind(s)),
    });
  if (limits.hideCinema) {
    checks.push({ hard: true, reason: "limit-cinema", hides: (s) => CINEMA.has(s.source) });
  }
  const { only } = limits;
  if (only)
    checks.push({
      hard: true,
      reason: "custom-filter",
      hides: (s) => !matchesCustomFilter(s, only),
    });
  if (limits.minQuality !== "any") {
    const floor = RANK[limits.minQuality];
    checks.push({ reason: "limit-low-quality", hides: (s) => RANK[s.resolution] < floor });
  }
  if (limits.maxQuality !== "any") {
    const ceiling = RANK[limits.maxQuality];
    checks.push({ reason: "limit-high-quality", hides: (s) => RANK[s.resolution] > ceiling });
  }
  if (limits.maxSizeGb > 0) {
    const most = limits.maxSizeGb * GIB;
    checks.push({
      reason: "limit-too-large",
      // The size of a pack is the whole season's, which says nothing about this episode.
      hides: (s) => s.size != null && s.size > most && !(episode && s.seasonPack),
    });
  }
  if (episode && limits.seasonPacks === "hide") {
    checks.push({ reason: "limit-season-pack", hides: (s) => s.seasonPack });
  }
  return checks;
}

/**
 * What may still play of a list that was kept. It can be from a download by hand, from before a
 * switch was turned or from a grown-up. A child has every limit here, a grown-up the kinds only.
 */
export function stillAllowed(
  list: ScoredStream[],
  limits: StreamLimits,
  opts: { child: boolean; episode: boolean },
): ScoredStream[] {
  const checks = checksOf(opts.child ? limits : { ...streamLimitsOf({}), off: limits.off }, opts.episode);
  return checks.reduce((all, check) => {
    const keep = all.filter((s) => (!check.everyRow && isYoutubeRow(s)) || !check.hides(s));
    return keep.length === 0 && !check.hard ? all : keep;
  }, list);
}

/** Single episodes ahead of packs, among sources that are equally ready and of the same addon rank. */
function episodesFirst(
  streams: ScoredStream[],
  debrids: DebridSlug[],
  byAddon: boolean,
): ScoredStream[] {
  const groups: ScoredStream[][] = [];
  let last = "";
  for (const s of streams) {
    const key = `${isCached(s, debrids)}|${byAddon ? (s.addonPriority ?? "") : ""}`;
    if (groups.length === 0 || key !== last) groups.push([]);
    groups[groups.length - 1].push(s);
    last = key;
  }
  return groups.flatMap((g) => [
    ...g.filter((s) => !s.seasonPack),
    ...g.filter((s) => s.seasonPack),
  ]);
}

/**
 * The limits picked in Settings. A limit that would leave nothing is not applied, so a choice of
 * quality never empties the list. Cinema recordings and a child's saved filter are the exceptions:
 * hidden means hidden.
 */
export function applyStreamLimits(
  found: { picker: RankedPicker; rejected: Rejection[] },
  limits: StreamLimits | undefined,
  opts: {
    activeDebrids: DebridSlug[];
    preferAac: boolean;
    respectAddonOrder: boolean;
    byAddon?: boolean;
    episode: boolean;
  },
): { picker: RankedPicker; rejected: Rejection[] } {
  if (!limits) return found;
  let all = found.picker.all;
  const hidden: Rejection[] = [];
  for (const check of checksOf(limits, opts.episode)) {
    // A YouTube row does not say what quality YouTube will give.
    const hides = (s: ParsedStream) => (check.everyRow || !isYoutubeRow(s)) && check.hides(s);
    const keep = all.filter((s) => !hides(s));
    if (keep.length === all.length || (keep.length === 0 && !check.hard)) continue;
    for (const stream of all) if (hides(stream)) hidden.push({ stream, reason: check.reason });
    all = keep;
  }
  let reranked = hidden.length > 0;
  if (!limits.preferHdr && all.some((s) => s.hdrFormat)) {
    reranked = true;
    all = all.map((s) => {
      const bonus = s.reasons.find((r) => r.signal === s.hdrFormat)?.delta ?? 0;
      return bonus
        ? {
            ...s,
            score: s.score - bonus,
            reasons: s.reasons.filter((r) => r.signal !== s.hdrFormat),
          }
        : s;
    });
  }
  let picker = reranked
    ? rankAndPick(all, opts.activeDebrids, opts.preferAac, opts.respectAddonOrder)
    : found.picker;
  if (opts.episode && limits.seasonPacks === "episodes" && picker.all.some((s) => s.seasonPack)) {
    const ordered = episodesFirst(
      picker.all,
      opts.activeDebrids,
      opts.respectAddonOrder || opts.byAddon === true,
    );
    const single = picker.primary?.seasonPack
      ? ordered.find((s) => !s.seasonPack && isCached(s, opts.activeDebrids))
      : null;
    picker = { ...picker, all: ordered, primary: single ?? picker.primary };
  }
  return { picker, rejected: hidden.length > 0 ? [...hidden, ...found.rejected] : found.rejected };
}
