import { activeProfileId } from "@/lib/active-profile-id";
import { randomUuid } from "@/lib/uuid";
import { PmdbApiError, pmdbRequest } from "./client";
import { markPmdbWatched } from "./history";
import { getTmdbForExternal, isKnownToPmdb, isUnknownToPmdb } from "./mappings";
import { retainPendingCompletion, type PendingResume, type SendResult } from "./pending-sync";
import { getSession, isAuthenticated } from "./session";
import type {
  PmdbResumePoint,
  PmdbResumeResponse,
  PmdbSaveResumeResponse,
  PmdbTarget,
  PmdbWatchedItem,
  PmdbWatchedResponse,
} from "./types";

const RESUME_LOOKUP_PER_PAGE = 100;
// The conflicting point was written moments ago, so it sits on the first
// pages. Bound the scan: every page is a request against the hourly budget.
const RESUME_LOOKUP_MAX_PAGES = 3;
const RESUME_DELETE_MAX_PAGES = 25;
const WATCHED_MAX_PAGES = 25;
/** How far the clocks of this device and the service may be apart. */
const CLOCK_SLACK_MS = 5 * 60_000;

function resumeSeasonEpisode(target: PmdbTarget): { season: number; episode: number } {
  if (target.media_type === "movie") return { season: 0, episode: 0 };
  return { season: target.season ?? 0, episode: target.episode ?? 0 };
}

function resumeBody(target: PmdbTarget, positionMs: number, runtimeMs: number) {
  const { season, episode } = resumeSeasonEpisode(target);
  return {
    tmdb_id: target.tmdb_id,
    media_type: target.media_type,
    season,
    episode,
    position_ms: Math.round(positionMs),
    runtime_ms: Math.round(runtimeMs),
    id_type: target.id_type,
    id_value: target.id_value,
  };
}

function isSameResumePoint(
  tmdbId: number | undefined,
  mediaType: string,
  season: number,
  episode: number,
  isMovie: boolean,
): (i: {
  tmdb_id: number;
  media_type: string;
  season?: number | null;
  episode?: number | null;
}) => boolean {
  return (i) => {
    if (tmdbId == null || i.tmdb_id !== tmdbId || i.media_type !== mediaType) return false;
    const iSeason = Number(i.season ?? 0);
    const iEpisode = Number(i.episode ?? 0);
    return isMovie ? iSeason === 0 && iEpisode === 0 : iSeason === season && iEpisode === episode;
  };
}

async function tmdbIdOf(target: PmdbTarget): Promise<number | null> {
  if (target.tmdb_id != null) return target.tmdb_id;
  if (!target.id_type || !target.id_value) return null;
  const found = await getTmdbForExternal(target.id_type, target.id_value).catch(() => null);
  if (!found || (found.media_type && found.media_type !== target.media_type)) return null;
  return found.tmdb_id;
}

/** After a look-up without a result: the service didn't answer, so it may still know the title. */
function lookUpFailed({ tmdb_id, id_type, id_value }: PmdbTarget): boolean {
  if (tmdb_id != null || !id_type || !id_value) return false;
  return !isUnknownToPmdb(id_type, id_value) && !isKnownToPmdb(id_type, id_value);
}

async function findResume(target: PmdbTarget): Promise<PmdbResumePoint | null> {
  const tmdbId = await tmdbIdOf(target);
  if (tmdbId == null) return null;
  const { season, episode } = resumeSeasonEpisode(target);
  const isMovie = target.media_type === "movie";
  const match = isSameResumePoint(tmdbId, target.media_type, season, episode, isMovie);
  for (let page = 1; page <= RESUME_LOOKUP_MAX_PAGES; page++) {
    try {
      const list = await pmdbRequest<PmdbResumeResponse>(
        `/api/external/resume?page=${page}&perPage=${RESUME_LOOKUP_PER_PAGE}`,
        { method: "GET" },
      );
      const found = list?.items?.find(match);
      if (found?.id) return found;
      const totalPages = Math.max(1, Number(list?.totalPages ?? 1) || 1);
      if (page >= totalPages || !Array.isArray(list?.items) || list.items.length === 0) return null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function pmdbDeleteResumeForTarget(
  target: PmdbTarget,
  stillOwned?: () => boolean,
  notAfter: number = Infinity,
): Promise<boolean> {
  const point = await findResume(target);
  if (!point || stillOwned?.() === false || Date.parse(point.updated) > notAfter) return false;
  return pmdbDeleteResume(point.id);
}

export async function pmdbDeleteResumesForTitle(
  target: PmdbTarget,
  options: { assertCurrent?: () => void } = {},
): Promise<number> {
  if (!isAuthenticated()) return 0;
  options.assertCurrent?.();
  let tmdbId = target.tmdb_id;
  if (tmdbId == null) {
    if (!target.id_type || !target.id_value) return 0;
    const found = await getTmdbForExternal(target.id_type, target.id_value).catch(() => null);
    options.assertCurrent?.();
    if (!found || (found.media_type && found.media_type !== target.media_type)) return 0;
    tmdbId = found.tmdb_id;
  }
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) return 0;

  const ids: string[] = [];
  for (let page = 1; page <= RESUME_DELETE_MAX_PAGES; page++) {
    options.assertCurrent?.();
    const list = await pmdbRequest<PmdbResumeResponse>(
      `/api/external/resume?page=${page}&perPage=${RESUME_LOOKUP_PER_PAGE}`,
      { method: "GET" },
    );
    options.assertCurrent?.();
    if (!Array.isArray(list?.items))
      throw new Error("PublicMetaDB resume state could not be read safely.");
    for (const item of list.items) {
      if (item.tmdb_id === tmdbId && item.media_type === target.media_type && item.id)
        ids.push(item.id);
    }
    const totalPages = Math.max(1, Number(list?.totalPages ?? 1) || 1);
    if (totalPages > RESUME_DELETE_MAX_PAGES)
      throw new Error("PublicMetaDB has too many resume pages to clear safely.");
    if (page >= totalPages || list.items.length === 0) break;
  }

  for (const id of ids) {
    options.assertCurrent?.();
    const ok = await pmdbDeleteResume(id);
    options.assertCurrent?.();
    if (!ok) throw new Error("PublicMetaDB did not confirm resume removal.");
  }
  return ids.length;
}

/** The place could not be saved; `refused` when trying the same again can't help. */
type SaveFailure = { failed: true; refused: boolean };

/** An answer about this one title, not about the network, the sign-in or the number of requests. */
function isLastingRefusal(error: unknown): boolean {
  if (!(error instanceof PmdbApiError)) return false;
  return error.status >= 400 && error.status < 500 && ![401, 403, 408, 429].includes(error.status);
}

export async function pmdbSaveResume(
  target: PmdbTarget,
  positionMs: number,
  runtimeMs: number,
): Promise<PmdbSaveResumeResponse | null> {
  const result = await saveResume(target, positionMs, runtimeMs);
  return result && "failed" in result ? null : result;
}

async function saveResume(
  target: PmdbTarget,
  positionMs: number,
  runtimeMs: number,
  isRetry = false,
): Promise<PmdbSaveResumeResponse | SaveFailure | null> {
  if (!isAuthenticated()) return null;
  const owner = activeProfileId();
  const session = getSession();
  const stillOwned = () => activeProfileId() === owner && getSession() === session;

  try {
    return await pmdbRequest<PmdbSaveResumeResponse>("/api/external/resume", {
      method: "POST",
      body: resumeBody(target, positionMs, runtimeMs),
    });
  } catch (err) {
    if (!isRetry && err instanceof PmdbApiError && err.status === 409) {
      try {
        const point = await findResume(target);
        if (point && stillOwned()) {
          await pmdbDeleteResume(point.id);
          // Somebody else's account must not get it: it waits for its own.
          if (stillOwned()) return await saveResume(target, positionMs, runtimeMs, true);
        }
      } catch (recoveryErr) {
        console.error("PublicMetaDB 409 recovery failed:", recoveryErr);
      }
    }
    console.error("PublicMetaDB resume save failed:", err);
    return { failed: true, refused: isLastingRefusal(err) };
  }
}

type Playback = {
  id: string;
  watchedAt?: string;
  watched: boolean;
  marking?: Promise<SendResult>;
};

// Replayed snapshots share the completion state of their live player, when present.
const activePlaybacks = new Map<string, Playback>();

export function startPmdbPlayback(): Playback {
  const playback: Playback = { id: randomUuid(), watched: false };
  activePlaybacks.set(playback.id, playback);
  return playback;
}

export function endPmdbPlayback(playback: Playback): void {
  activePlaybacks.delete(playback.id);
}

const isNewer = (time: string | null | undefined, than: number): boolean =>
  Date.parse(time ?? "") > than;

async function readPages<T>(path: string, max: number, page: (items: T[]) => boolean) {
  for (let number = 1, total = 1; number <= Math.min(total, max); number++) {
    const list = await pmdbRequest<{ items?: T[]; totalPages?: number }>(
      `${path}?page=${number}&perPage=${RESUME_LOOKUP_PER_PAGE}`,
      { method: "GET" },
    );
    if (!Array.isArray(list?.items)) throw new Error("PublicMetaDB could not be read.");
    if (!page(list.items) || list.items.length === 0) return;
    total = Math.max(1, Number(list.totalPages ?? 1) || 1);
  }
}

/**
 * Which waiting places another device has overtaken: the service holds a later one, or the title
 * was finished later. A finished title is never dropped here, it did happen.
 */
export async function pmdbSuperseded(
  waiting: PendingResume[],
): Promise<{ newer: Set<string>; unsure: Set<string> }> {
  const overtaken = new Set<string>();
  const unsure = new Set<string>();
  const found = { newer: overtaken, unsure };
  const open: { place: PendingResume; same: ReturnType<typeof isSameResumePoint> }[] = [];
  for (const place of waiting) {
    if (place.watchedAt) continue;
    const { target } = place;
    const tmdbId = await tmdbIdOf(target);
    if (tmdbId == null) {
      if (lookUpFailed(target)) unsure.add(place.key);
      continue;
    }
    const { season, episode } = resumeSeasonEpisode(target);
    const isMovie = target.media_type === "movie";
    open.push({
      place,
      same: isSameResumePoint(tmdbId, target.media_type, season, episode, isMovie),
    });
  }
  if (open.length === 0) return found;
  const look = <T extends PmdbResumePoint | PmdbWatchedItem>(
    items: T[],
    time: (item: T) => string | null,
  ) => {
    for (const { place, same } of open)
      if (items.some((item) => isNewer(time(item), place.at + CLOCK_SLACK_MS) && same(item)))
        overtaken.add(place.key);
    return overtaken.size < open.length;
  };
  await readPages<PmdbResumeResponse["items"][number]>(
    "/api/external/resume",
    RESUME_DELETE_MAX_PAGES,
    (items) => look(items, (item) => item.updated),
  );
  if (overtaken.size === open.length) return found;
  const oldest = Math.min(...open.map(({ place }) => place.at));
  await readPages<PmdbWatchedResponse["items"][number]>(
    "/api/external/watched",
    WATCHED_MAX_PAGES,
    (items) => {
      if (!look(items, (item) => item.watched_at)) return false;
      // Newest first: what follows is from before all that waits here.
      const times = items.map((item) => Date.parse(item.watched_at ?? ""));
      const last = times[times.length - 1];
      const newestFirst =
        times[0] > last && times.every((time, i) => i === 0 || time <= times[i - 1]);
      return !newestFirst || last >= oldest;
    },
  );
  return found;
}

export async function syncPmdbPlayback(snapshot: PendingResume): Promise<SendResult> {
  const { target, positionMs, runtimeMs, playbackId } = snapshot;
  const playback = playbackId ? activePlaybacks.get(playbackId) : undefined;
  const owner = activeProfileId();
  const session = getSession();
  const stillOwned = () => activeProfileId() === owner && getSession()?.apiKey === session?.apiKey;
  if (!session) return false;
  if (playback?.watched) return true;

  if (!snapshot.watchedAt && !playback?.watchedAt) {
    const response = await saveResume(target, positionMs, runtimeMs);
    if (!response) return false;
    if ("failed" in response) return response.refused ? "refused" : false;
    if (response.action !== "completed") return true;
    if (!stillOwned()) return false;
  }

  if (playback?.watched) return true;
  const watchedAt =
    playback?.watchedAt ?? snapshot.watchedAt ?? new Date(snapshot.at).toISOString();
  retainPendingCompletion(snapshot, watchedAt);
  if (playback?.marking) return playback.marking;

  let error: unknown;
  const mark: Promise<SendResult> = markPmdbWatched(target, watchedAt, {
    failed: (reason) => {
      error = reason;
    },
    assertCurrent: () => {
      if (!stillOwned())
        throw new DOMException("PublicMetaDB playback owner changed", "AbortError");
    },
  }).then(async (ok) => {
    if (!stillOwned()) return false;
    if (!ok) {
      const unknown =
        target.tmdb_id == null && isUnknownToPmdb(target.id_type ?? "", target.id_value ?? "");
      return unknown || isLastingRefusal(error) ? "refused" : false;
    }
    if (playback) playback.watched = true;
    // Sent later, a place from after it is somebody watching the title again.
    const notAfter = playback ? Infinity : Math.max(snapshot.at, Date.parse(watchedAt) || 0);
    await pmdbDeleteResumeForTarget(target, stillOwned, notAfter + CLOCK_SLACK_MS);
    return true;
  });

  if (playback) {
    playback.watchedAt = watchedAt;
    playback.marking = mark;
  }
  try {
    return await mark;
  } finally {
    if (playback) playback.marking = undefined;
  }
}

export async function pmdbDeleteResumeOutcome(
  resumeId: string,
): Promise<{ ok: boolean; retryAfterMs?: number; rateLimited?: boolean }> {
  if (!isAuthenticated() || !resumeId) return { ok: false };

  try {
    await pmdbRequest(`/api/external/resume/${encodeURIComponent(resumeId)}`, {
      method: "DELETE",
    });
    return { ok: true };
  } catch (err) {
    if (err instanceof PmdbApiError) {
      if (err.status === 404) return { ok: true };
      const retryAfterMs = err.retryAt != null ? Math.max(0, err.retryAt - Date.now()) : undefined;
      return {
        ok: false,
        ...(retryAfterMs != null ? { retryAfterMs } : {}),
        ...(err.status === 429 ? { rateLimited: true } : {}),
      };
    }
    return { ok: false };
  }
}

export async function pmdbDeleteResume(resumeId: string): Promise<boolean> {
  return (await pmdbDeleteResumeOutcome(resumeId)).ok;
}
