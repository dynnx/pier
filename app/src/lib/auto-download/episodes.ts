import { outAt } from "@/lib/dates";
import type { AutoDlSeries } from "@/lib/auto-download";
import type { Meta } from "@/lib/cinemeta";
import { activeDownloadFor } from "@/lib/download/downloads-store";
import type { PlayEpisode } from "@/lib/view";

type AiredEpisode = {
  season: number;
  episode: number;
  rel: number;
  videoId?: string;
  name?: string;
};

export function grabKey(seriesId: string, season: number, episode: number): string {
  return `${seriesId}:S${season}E${episode}`;
}

function airedEpisodes(meta: Meta): AiredEpisode[] {
  const now = Date.now();
  const out: AiredEpisode[] = [];
  for (const v of meta.videos ?? []) {
    const season = v.season;
    const episode = v.episode ?? v.number;
    if (typeof season !== "number" || typeof episode !== "number") continue;
    if (season < 1) continue;
    const raw = v.released ?? v.firstAired;
    const rel = outAt(raw);
    if (!Number.isFinite(rel) || rel > now) continue;
    out.push({ season, episode, rel, videoId: v.id, name: v.name ?? v.title });
  }
  return out;
}

export function nextUnairedDate(meta: Meta): number | null {
  const now = Date.now();
  let soonest: number | null = null;
  for (const v of meta.videos ?? []) {
    const season = v.season;
    const episode = v.episode ?? v.number;
    if (typeof season !== "number" || season < 1) continue;
    if (typeof episode !== "number") continue;
    const raw = v.released ?? v.firstAired;
    const rel = outAt(raw);
    if (!Number.isFinite(rel) || rel <= now) continue;
    if (soonest == null || rel < soonest) soonest = rel;
  }
  return soonest;
}

function alreadyDownloaded(
  metaId: string,
  season: number,
  episode: number,
  cutOff: boolean,
): boolean {
  const d = activeDownloadFor(metaId, season, episode);
  if (!d || (cutOff && d.status === "interrupted")) return false;
  return d.status !== "canceled" && d.status !== "error";
}

/**
 * Whether an episode came out after the rule was made. A list that gives only the day says
 * midnight: on the day the rule was made it is still to come, or came a moment ago.
 */
function isNew(series: AutoDlSeries, rel: number): boolean {
  if (rel >= series.addedAt) return true;
  const day = new Date(series.addedAt).setHours(0, 0, 0, 0);
  return rel === day;
}

/** Episodes a rule doesn't fetch now, though they aired. */
export type LeftOut = {
  /** Filler, or turned down by the person: a rule for the next few episodes goes on past it. */
  passed?: (key: string, episode: number) => boolean;
  /** Waits for the person's yes or for its next try, so it is one of the next few already. */
  asked?: (key: string) => boolean;
  /** This rule's own download of it failed, or was cut off by closing Pier: it is tried again. */
  failed?: (key: string) => boolean;
};

/**
 * The season a rule "until the season ends" is about when it starts now, if one can be told.
 * Between two seasons, before the next one has a date, it can't: the one that is over isn't it.
 */
export function currentSeason(series: AutoDlSeries, meta: Meta): number | null {
  const all = series.episodes === "all";
  const aired = airedEpisodes(meta)
    .filter((a) => all || isNew(series, a.rel))
    .sort((a, b) => a.rel - b.rel || a.season - b.season);
  const latest = aired.length > 0 ? Math.max(...aired.map((a) => a.season)) : null;
  if (all && latest != null) return latest;
  // Came out before the first check that could tell: it began with the first of them.
  if (aired.length > 0 && series.grabbedKeys.length === 0) return aired[0].season;
  const next = nextUnairedDate(meta);
  const coming = (meta.videos ?? []).find(
    (v) => next != null && (v.season ?? 0) >= 1 && outAt(v.released ?? v.firstAired) === next,
  );
  return coming?.season ?? latest;
}

export function eligibleEpisodes(
  series: AutoDlSeries,
  meta: Meta,
  grabbed: Set<string>,
  { passed, asked, failed }: LeftOut = {},
): PlayEpisode[] {
  const aired = airedEpisodes(meta).filter(
    (a) => series.episodes === "all" || isNew(series, a.rel),
  );
  if (aired.length === 0) return [];

  let pool = aired;
  if (series.stop.kind === "seasonEnd") {
    const season = series.stop.season ?? currentSeason(series, meta);
    pool = aired.filter((a) => a.season === season);
  }
  pool = pool.slice().sort((a, b) => a.season - b.season || a.episode - b.episode);

  const remaining =
    series.stop.kind === "count"
      ? Math.max(
          0,
          series.stop.value - (series.grabbedCount - (series.stop.from ?? series.grabbedCount)),
        )
      : Infinity;

  const eps: PlayEpisode[] = [];
  const picked = new Set<string>();
  for (const a of pool) {
    if (picked.size >= remaining) break;
    const key = grabKey(series.id, a.season, a.episode);
    if (picked.has(key)) continue;
    if (grabbed.has(key)) continue;
    const cutOff = failed?.(key) ?? false;
    if (alreadyDownloaded(series.id, a.season, a.episode, cutOff)) continue;
    if (meta.id !== series.id && alreadyDownloaded(meta.id, a.season, a.episode, cutOff)) continue;
    if (passed?.(key, a.episode)) continue;
    picked.add(key);
    if (asked?.(key)) continue;
    eps.push({ season: a.season, episode: a.episode, videoId: a.videoId, name: a.name });
  }
  return eps;
}
