import { isDetectedAnime } from "@/lib/anime-detect";
import { readActiveStremioAuthKey } from "@/lib/auth";
import type { Meta } from "@/lib/cinemeta";
import { resolveMeta } from "@/lib/meta-resource";
import { tmdbDetails } from "@/lib/providers/tmdb/tmdb-details";
import { isAnimeId } from "@/lib/series-episodes";
import { loadStoredSettings } from "@/lib/settings/load";
import { findFillerSoon, knownFiller, type SkipEpisode } from "@/lib/skip-filler";
import type { PlayEpisode } from "@/lib/view";
import { bpResumeMark } from "@/views/big-picture/detail/bp-resume-mark";
import { bpSavedPlace, placeEpisode } from "@/views/big-picture/detail/bp-saved-place";
import { accountRecord } from "@/views/big-picture/use-bp-library-item";

const PATIENCE_MS = 6000;

const inTime = <T>(job: Promise<T>): Promise<T | undefined> =>
  Promise.race([
    job.catch(() => undefined),
    new Promise<undefined>((done) => setTimeout(done, PATIENCE_MS)),
  ]);

/**
 * The episode Play means when a phone asks for a show without naming one: where this computer
 * or the account was in it, else the first. `sure` is false when the account gave no answer and
 * nothing else is known, so that a first episode doesn't start over a place saved elsewhere.
 */
export async function showStart(
  meta: Meta,
  tmdbKey: string,
): Promise<{ episode?: PlayEpisode; sure: boolean }> {
  if (meta.type !== "series" || isAnimeId(meta.id)) return { sure: true };
  const authKey = readActiveStremioAuthKey();
  const list = (id: string) =>
    inTime(resolveMeta(authKey, "series", id, { requireVideos: true })).then((m) => m?.videos);
  let imdbId = meta.id.startsWith("tt") ? meta.id : null;
  let tmdbId = Number(/^tmdb:(?:tv|series):(\d+)$/.exec(meta.id)?.[1]) || null;
  if (!imdbId) {
    const detail = await inTime(tmdbDetails(tmdbKey, meta));
    imdbId = detail?.imdbId ?? null;
    tmdbId ??= detail?.kind === "tv" ? detail.id : null;
  }
  const [own, record] = await Promise.all([
    list(meta.id),
    inTime(accountRecord(authKey, meta.id, imdbId)),
  ]);
  const videos = own?.length ? own : imdbId && imdbId !== meta.id ? await list(imdbId) : own;
  const show = { ...meta, videos };
  const pick = (skip?: SkipEpisode) =>
    bpSavedPlace(show, imdbId, tmdbId, record ?? null, undefined, skip);
  const skipsFiller = loadStoredSettings().skipFiller;
  if (skipsFiller)
    await findFillerSoon({ id: meta.id, anime: isDetectedAnime(meta.id) }, (skip) =>
      placeEpisode(show, pick(skip)),
    );
  const place = pick(skipsFiller ? knownFiller(meta.id) : undefined);
  const mark = bpResumeMark(show, place, { episodes: [], byKey: new Map() });
  if (mark.ep) return { episode: mark.ep, sure: mark.resumed || record !== undefined };
  const { season = 0, episode = 0 } = place?.state ?? {};
  if (season > 0 && episode > 0) return { episode: { season, episode }, sure: true };
  return { episode: { season: 1, episode: 1 }, sure: record !== undefined };
}
