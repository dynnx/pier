import { stremioProfileId } from "@/lib/active-profile-id";
import { meta as fetchCinemetaMeta } from "@/lib/cinemeta";
import type { LibraryItem } from "@/lib/stremio";
import { decodeWatchedEpisodes } from "@/lib/stremio-watched";
import {
  applyRemoteWatched,
  manualWatchedState,
  remoteWatchedKeys,
  unwatchedAt,
} from "@/lib/manual-watched";
import { isMovieWatchedLocal, movieUnwatchedAt, setMovieWatchedLocal } from "@/lib/movie-watched";
import { noteFromAccount } from "@/lib/ticks-of";
import { detectAnimeForCw, isDetectedAnime } from "@/lib/anime-detect";

const reconciled = new Set<string>();
const lastPullMtime = new Map<string, number>();

export function resetReconciledStremioWatched(): void {
  reconciled.clear();
  lastPullMtime.clear();
}

if (typeof window !== "undefined") {
  window.addEventListener("harbor:watched-changed", resetReconciledStremioWatched);
}
const ANIME_ID = /^(kitsu|mal|anilist|anidb):/;

function isSeries(i: LibraryItem): boolean {
  return i.type === "series" || i.type === "tv" || i.type === "channel";
}

function changedAt(i: LibraryItem): number {
  const raw = i._mtime as unknown;
  const at = typeof raw === "number" ? raw : Date.parse(String(raw ?? ""));
  return Number.isFinite(at) ? at : 0;
}

/**
 * When it was last watched, or 0. Only this can be newer than an untick here:
 * Stremio's record also changes for other reasons, which say nothing about watching.
 */
function watchedAt(i: LibraryItem): number {
  const at = Date.parse(i.state?.lastWatched ?? "");
  return Number.isFinite(at) ? at : 0;
}

export function reconcileRemoteWatched(items: LibraryItem[]): void {
  for (const i of items) {
    if (i.removed && !i.temp) continue;
    if (ANIME_ID.test(i._id) || i.isAnime === true || isDetectedAnime(i._id)) continue;
    const key = `${stremioProfileId()}|${i._id}|${String(i._mtime ?? "")}`;
    if (reconciled.has(key)) continue;
    reconciled.add(key);
    if (!isSeries(i)) {
      const remoteWatched = (i.state?.flaggedWatched ?? 0) > 0 || (i.state?.timesWatched ?? 0) > 0;
      const unwatched = movieUnwatchedAt(i._id);
      const newer = unwatched === 0 || watchedAt(i) > unwatched;
      if (remoteWatched && !isMovieWatchedLocal(i._id) && newer) {
        noteFromAccount([i._id]);
        setMovieWatchedLocal(i._id, true, undefined, "service");
      }
      continue;
    }
    const watched = i.state?.watched;
    if (typeof watched === "string" && watched.length > 0) {
      void applySeries(i._id, watched, changedAt(i), watchedAt(i));
    }
  }
}

async function applySeries(
  id: string,
  watched: string,
  remoteMtime: number,
  lastWatched: number,
): Promise<void> {
  if (!id.startsWith("tt")) return;
  const profile = stremioProfileId();
  if (!isDetectedAnime(id)) await detectAnimeForCw([{ _id: id, type: "series" }]);
  if (isDetectedAnime(id)) return;
  const full = await fetchCinemetaMeta("series", id).catch(() => null);
  const videos = full?.videos;
  if (!videos?.length) return;
  const keys = await decodeWatchedEpisodes(watched, videos).catch(() => new Set<string>());
  // Another profile was opened meanwhile, perhaps with another account.
  if (stremioProfileId() !== profile) {
    // Taken when that one is open again.
    for (const key of reconciled) if (key.startsWith(`${profile}|${id}|`)) reconciled.delete(key);
    return;
  }
  if (keys.size === 0) return;
  const add: Array<{ season: number; episode: number }> = [];
  for (const k of keys) {
    const parts = k.split(":");
    const season = Number(parts[0]);
    const episode = Number(parts[1]);
    if (!Number.isInteger(season) || !Number.isInteger(episode)) continue;
    const st = manualWatchedState(id, season, episode);
    if (st === undefined) add.push({ season, episode });
    else if (st === false && lastWatched > (unwatchedAt(id, season, episode) ?? 0)) {
      add.push({ season, episode });
    }
  }
  const unset: Array<{ season: number; episode: number }> = [];
  const canUnset = remoteMtime > (lastPullMtime.get(`${profile}|${id}`) ?? 0);
  if (canUnset) {
    for (const rk of remoteWatchedKeys(id)) {
      if (keys.has(rk)) continue;
      const parts = rk.split(":");
      const season = Number(parts[0]);
      const episode = Number(parts[1]);
      if (!Number.isInteger(season) || !Number.isInteger(episode)) continue;
      if (manualWatchedState(id, season, episode) === true) unset.push({ season, episode });
    }
  }
  noteFromAccount(add.map(({ season, episode }) => `${id}|${season}|${episode}`));
  applyRemoteWatched(id, add, unset);
  if (canUnset) lastPullMtime.set(`${profile}|${id}`, remoteMtime);
}
