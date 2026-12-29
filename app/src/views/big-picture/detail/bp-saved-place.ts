import { useCallback, useSyncExternalStore } from "react";
import { isDetectedAnime } from "@/lib/anime-detect";
import type { Meta } from "@/lib/cinemeta";
import { localToLibraryItem } from "@/lib/continue-watching";
import { isCwDismissed, useCwDismissVersion } from "@/lib/cw-dismiss";
import { outAt } from "@/lib/dates";
import { advancePastFinished } from "@/lib/detail-resume-advance";
import {
  localCwEntry,
  localCwEntryMerged,
  localCwVersion,
  subscribeLocalCw,
  type LocalCwEntry,
} from "@/lib/local-cw";
import {
  manualWatchedState,
  manualWatchedVersion,
  subscribeManualWatched,
} from "@/lib/manual-watched";
import { lastPlayedEpisode } from "@/lib/resume";
import { useSettings } from "@/lib/settings";
import { usePastFiller, type SkipEpisode } from "@/lib/skip-filler";
import { episodeFromVideoId, type LibraryItem } from "@/lib/stremio";
import type { PlayEpisode } from "@/lib/view";
import { watchedThresholdForId } from "@/lib/watched-threshold";

type Place = {
  season: number;
  episode: number;
  t: number;
  at: number;
  length: number;
};

// Accounts write a next episode that has not begun as one millisecond in.
const NOT_BEGUN = { at: 1, length: 3_600_000 };

function idsOf(metaId: string, imdbId: string | null, tmdbId: number | null): string[] {
  const ids = new Set([metaId]);
  if (imdbId) ids.add(imdbId);
  if (tmdbId != null) ids.add(`tmdb:tv:${tmdbId}`).add(`tmdb:${tmdbId}`);
  for (const id of [...ids]) {
    const bare = id.replace(/^(series|tmdb):/, "").replace(/^tv:/, "");
    if (bare) ids.add(bare).add(`tmdb:${bare}`).add(`series:${bare}`);
  }
  return [...ids];
}

function accountPlace(item: LibraryItem | null): Place | null {
  const state = item?.state;
  if (!item || !state) return null;
  const named =
    (state.episode ?? 0) > 0
      ? { season: state.season ?? 1, episode: state.episode! }
      : episodeFromVideoId(state.video_id);
  if (!named?.episode) return null;
  // Saving a show for later changes the record too, and is no place in it.
  const t = state.timeOffset > 0 ? Date.parse(item._mtime || state.lastWatched || "") : 0;
  return {
    ...named,
    t: Number.isFinite(t) ? t : 0,
    at: state.timeOffset,
    length: state.duration,
  };
}

/**
 * With an account a play is only kept in the person's own places, and a finished episode nowhere
 * else. One they took off Continue Watching since is no place to go on.
 */
function savedCard(id: string): LocalCwEntry | null {
  const newest = localCwEntryMerged(id);
  return newest && isCwDismissed(localToLibraryItem(newest)) ? localCwEntry(id) : newest;
}

function devicePlace(ids: string[]): Place | null {
  const found: Place[] = [];
  for (const id of ids) {
    const card = savedCard(id);
    if (card?.type === "series" && (card.season ?? 0) > 0 && (card.episode ?? 0) > 0)
      found.push({
        season: card.season!,
        episode: card.episode!,
        t: card.t,
        at: card.positionMs,
        length: card.durationMs,
      });
    const last = lastPlayedEpisode(id);
    if (last)
      found.push({
        season: last.season,
        episode: last.episode,
        t: last.t,
        at: last.ms,
        length: last.pct ? last.ms / last.pct : 0,
      });
  }
  return found
    .filter((p) => ids.every((id) => manualWatchedState(id, p.season, p.episode, ids) !== false))
    .reduce<Place | null>((best, p) => (!best || p.t > best.t ? p : best), null);
}

type Chosen = { season: number; episode: number; t: number };

/**
 * Where a show goes on: the account's record, or the place saved on this device when that is
 * newer or there is no account. Without the second, Play began every show at its first episode.
 * A card that named the next episode counts as a place from the moment it was pressed.
 */
export function bpSavedPlace(
  meta: Meta | null,
  imdbId: string | null,
  tmdbId: number | null,
  account: LibraryItem | null,
  card?: Chosen,
  skip?: SkipEpisode,
): LibraryItem | null {
  if (!meta || (meta.type !== "series" && meta.type !== "anime")) return account;
  const known = accountPlace(account);
  const saved = devicePlace(idsOf(meta.id, imdbId, tmdbId));
  const here = card && card.t > (saved?.t ?? -1) ? { ...card, at: 0, length: 0 } : saved;
  const isAnime = meta.type === "anime";
  const fromAccount = known !== null && known.t >= (here?.t ?? -1);
  // The account keeps a finished episode as the place, so the next one is meant.
  const seenThere =
    fromAccount && known.at >= (known.length * watchedThresholdForId(meta.id, isAnime, 90)) / 100;
  const place = fromAccount ? known : here;
  if (!place) return account;
  // Filler that was only written down as the next one, and never begun or pressed.
  const pastIt =
    (fromAccount || here === saved) && place.at <= 1 && !!skip?.(place.season, place.episode);
  if (fromAccount && !pastIt && !(known.length > 0 && seenThere)) return account;
  const now = Date.now();
  const out = (meta.videos ?? []).filter((v) => !(outAt(v.released ?? v.firstAired) > now));
  const next = advancePastFinished(
    meta.id,
    place,
    out,
    seenThere || pastIt ? new Set([`${place.season}:${place.episode}`]) : undefined,
    isAnime,
    skip,
  );
  // With nothing after it the filler itself is where the person is, not the start of the show.
  if (!next) return pastIt ? bpSavedPlace(meta, imdbId, tmdbId, account, card) : account;
  const same = next.season === place.season && next.episode === place.episode;
  const { at, length } = same && place.at > 0 && place.length > 0 ? place : NOT_BEGUN;
  const when = new Date(place.t).toISOString();
  return {
    ...(account ?? {
      _id: meta.id,
      type: "series",
      name: meta.name,
      removed: false,
      temp: true,
      _ctime: when,
    }),
    _mtime: when,
    state: {
      ...account?.state,
      season: next.season,
      episode: next.episode,
      video_id: undefined,
      timeOffset: at,
      duration: length,
    },
  };
}

/** The episode of a place, with what its filler mark is found by. */
export function placeEpisode(meta: Meta | null, item: LibraryItem | null): PlayEpisode | null {
  const at = item?.state;
  if (!at?.season || !at.episode) return null;
  const video = meta?.videos?.find(
    (v) => (v.season ?? 1) === at.season && (v.episode ?? v.number) === at.episode,
  );
  return {
    season: at.season,
    episode: at.episode,
    airDate: video?.released ?? video?.firstAired,
    ...(/^kitsu:\d+:\d+$/.test(video?.id ?? "") ? { kitsuStreamId: video!.id } : {}),
  };
}

export function useBpSavedPlace(
  meta: Meta | null,
  imdbId: string | null,
  tmdbId: number | null,
  account: LibraryItem | null,
  card?: Chosen,
  anime = false,
): LibraryItem | null {
  const places = useSyncExternalStore(subscribeLocalCw, localCwVersion);
  const ticks = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);
  const dismissals = useCwDismissVersion();
  const { settings } = useSettings();
  const pick = useCallback(
    (skip?: SkipEpisode) => bpSavedPlace(meta, imdbId, tmdbId, account, card, skip),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [meta, imdbId, tmdbId, account, places, ticks, dismissals, card?.t],
  );
  return usePastFiller(
    settings.skipFiller,
    {
      id: meta?.id ?? "",
      anime: anime || meta?.type === "anime" || isDetectedAnime(meta?.id ?? ""),
    },
    pick,
    (item) => placeEpisode(meta, item),
  );
}
