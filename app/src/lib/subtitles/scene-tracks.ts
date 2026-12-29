import { invoke } from "@tauri-apps/api/core";
import type { PlayerBridge, TrackInfo } from "@/lib/player/bridge";
import type { PlayEpisode } from "@/lib/view";
import { decodeSubtitleBytes } from "./encoding";
import { embeddedSubIndex, getCuesAnySource, resolveReadableUrl } from "./extract";
import { langScore } from "./language";
import { fetchAndParse, parseSubtitle, type SubCue } from "./parser";
import { SUBTITLE_PREPARATION_LIMITS } from "./prepare";
import { readNonNetworkSubtitleBytes } from "./save-to-disk";

const PICTURES = /pgs|dvd|dvb|vobsub|xsub/i;

/** Tracks with words in them. Blu-ray and DVD subtitles are pictures. */
export function sceneTracks(tracks: readonly TrackInfo[]): TrackInfo[] {
  return tracks.filter((track) => !PICTURES.test(track.codec ?? ""));
}

/** What is on screen now, or else the fullest one in a language the person reads. */
export function sceneTrack(
  tracks: readonly TrackInfo[],
  preferred: readonly string[],
): TrackInfo | null {
  const usable = sceneTracks(tracks);
  const shown = tracks.find((track) => track.selected);
  const own = usable.find((track) => track.id === shown?.id);
  if (own) return own;
  const wanted = shown?.lang ? [shown.lang, ...preferred] : [...preferred];
  const rank = (track: TrackInfo) =>
    langScore(track.lang ?? "", wanted) * 2 - (track.forced ? 1 : 0);
  return [...usable].sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

export type SceneCues = { ok: true; cues: SubCue[] } | { ok: false; reason: "pictures" | "unread" };

export async function readSceneCues(
  bridge: PlayerBridge,
  tracks: readonly TrackInfo[],
  track: TrackInfo | null,
  media: { url: string | null; headers?: Record<string, string> },
): Promise<SceneCues> {
  const unread = { ok: false, reason: "unread" } as const;
  if (!track) return { ok: false, reason: tracks.length > 0 ? "pictures" : "unread" };
  try {
    if (track.selected) {
      const read = await getCuesAnySource(bridge, media.url, media.headers);
      if (read.ok) return { ok: true, cues: read.source.cues };
      return /image|bitmap/i.test(read.reason) ? { ok: false, reason: "pictures" } : unread;
    }
    let cues: SubCue[] = [];
    if (track.url && !/^https?:/i.test(track.url)) {
      const bytes = await readNonNetworkSubtitleBytes(
        track.url,
        SUBTITLE_PREPARATION_LIMITS.subtitleFileBytes,
      );
      cues = parseSubtitle(decodeSubtitleBytes(bytes, { lang: track.lang }));
    } else if (track.url) {
      const readable = await resolveReadableUrl(track.url);
      if (readable) cues = await fetchAndParse(readable);
    } else if (!track.external) {
      const loaded = bridge.getLoadedMediaSource?.() ?? media;
      if (!loaded.url) return unread;
      const srt = await invoke<string>("subtitle_extract", {
        source: loaded.url,
        streamIndex: embeddedSubIndex([...tracks], track.id),
        headers: loaded.headers ?? null,
      });
      cues = parseSubtitle(srt, "srt");
    }
    return cues.length > 0 ? { ok: true, cues } : unread;
  } catch (error) {
    return /image|bitmap/i.test(String(error)) ? { ok: false, reason: "pictures" } : unread;
  }
}

/** Another episode in the numbers the playing one is counted in. Null: it can't be named. */
export function neighbourEpisode(
  current: PlayEpisode,
  season: number,
  episode: number,
): PlayEpisode | null {
  const by = episode - current.episode;
  const to: PlayEpisode = { season, episode };
  if (current.kitsuStreamId) {
    const id = /^(.+):(\d+)$/.exec(current.kitsuStreamId);
    if (!id || season !== current.season || Number(id[2]) + by < 1) return null;
    to.kitsuStreamId = `${id[1]}:${Number(id[2]) + by}`;
  }
  if (season === current.season) {
    if (current.imdbSeason != null) to.imdbSeason = current.imdbSeason;
    if (current.imdbEpisode != null) to.imdbEpisode = current.imdbEpisode + by;
  }
  if (current.imdbId) to.imdbId = current.imdbId;
  return to;
}
