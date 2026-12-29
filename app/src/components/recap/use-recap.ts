import { useEffect, useMemo, useState } from "react";
import { useAnilistWatched } from "@/lib/anilist/use-anilist-watched";
import { useAnilist } from "@/lib/anilist/provider";
import type { Meta } from "@/lib/cinemeta";
import { manualWatchedState } from "@/lib/manual-watched";
import { useMal } from "@/lib/mal/provider";
import { useMalWatched } from "@/lib/mal/use-mal-watched";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { usePublicMetaDb } from "@/lib/publicmetadb/provider";
import { useSettings } from "@/lib/settings";
import { useSimkl } from "@/lib/simkl/provider";
import { useTrakt } from "@/lib/trakt/provider";
import type { PlayEpisode } from "@/lib/view";
import { useEntryTrackerWatched } from "@/views/detail/anime-episodes/use-entry-tracker-watched";
import { animeSeasonKey } from "@/views/detail/anime-episodes/anime-season-key";
import { useSimklAnimeWatched } from "@/views/detail/anime-episodes/use-simkl-anime-watched";
import { usePlayerWatched } from "@/views/player/hooks/use-player-watched";
import {
  buildRecap,
  recapRows,
  type Recap,
  type RecapEntry,
  type RecapRow,
} from "@/lib/recap/build";
import { loadRecap } from "@/lib/recap/load";
import { isAnimeId } from "@/lib/series-episodes";

type Going = Pick<PlayEpisode, "season" | "episode"> &
  Partial<Pick<PlayEpisode, "kitsuStreamId" | "imdbSeason" | "imdbEpisode">>;

const NONE: RecapEntry[] = [];

/** The row of the episode the person goes on with, matched like the player's next episode. */
export function findGoing(rows: RecapRow[], id: string, going: Going): RecapRow | null {
  const own = rows.filter((row) => row.id === id);
  return (
    (going.kitsuStreamId && own.find((row) => row.source.kitsuStreamId === going.kitsuStreamId)) ||
    (going.imdbSeason != null &&
      going.imdbEpisode != null &&
      own.find(
        (row) =>
          row.source.imdbSeason === going.imdbSeason &&
          row.source.imdbEpisode === going.imdbEpisode,
      )) ||
    own.find((row) => row.season === going.season && row.episode === going.episode) ||
    null
  );
}

/** What this person has seen of a show, told by the show's own episode texts. */
export function useRecap(params: {
  meta: Meta;
  /** The show, or the anime entry, that is open. */
  id: string;
  imdbId: string | null;
  authKey: string | null;
  going: Going | null;
  /** The player: only what comes before the episode that plays, and nothing when that is unknown. */
  strict: boolean;
  enabled: boolean;
}): { recap: Recap | null; settled: boolean; ids: string[] } {
  const { meta, id, imdbId, authKey, going, strict, enabled } = params;
  const { settings } = useSettings();
  const trakt = useTrakt().isConnected;
  const simkl = useSimkl().isConnected;
  const pmdb = usePublicMetaDb().isConnected;
  const anilist = useAnilist().isConnected;
  const mal = useMal().isConnected;
  const elsewhere = trakt || simkl || pmdb || anilist || mal;
  const [loaded, setLoaded] = useState<{ id: string; entries: RecapEntry[] } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    void loadRecap({
      meta,
      id,
      imdbId,
      tmdbKey: settings.tmdbKey,
      elsewhere,
      signal: stop.signal,
    })
      .catch(() => NONE)
      .then((entries) => {
        if (!stop.signal.aborted) setLoaded({ id, entries });
      });
    return () => stop.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, id, meta.id, imdbId, settings.tmdbKey, elsewhere]);

  const entries = enabled && loaded?.id === id ? loaded.entries : NONE;
  // The list services count an entry's own episodes, without its specials.
  const counted = useMemo(
    () =>
      entries.flatMap((entry) =>
        entry.episodes
          .filter((ep) => ep.season >= 1 && ep.imdbSeason !== 0)
          .map(
            (ep) =>
              ({
                id: `${entry.id}:${ep.season}:${ep.episode}`,
                number: ep.episode,
                seasonNumber: ep.season,
                airdate: ep.airDate,
                streamId: ep.kitsuStreamId,
                imdbSeason: ep.imdbSeason,
                imdbEpisode: ep.imdbEpisode,
                sourceMetaId: entry.id,
              }) as unknown as KitsuEpisode,
          ),
      ),
    [entries],
  );
  const own = useMemo(() => counted.filter((ep) => ep.sourceMetaId === id), [counted, id]);
  const isAnime = own.length > 0 && /^(?:kitsu|mal|anilist|anidb):/.test(id);
  const { watchedKeys: anilistOwn } = useAnilistWatched(isAnime ? id : "", own);
  const { watchedKeys: malOwn } = useMalWatched(isAnime ? id : "", own);
  const perEntry = useEntryTrackerWatched(isAnime ? counted : (NONE as never[]));
  const simklBySource = useSimklAnimeWatched(isAnime ? counted : (NONE as never[]), id, imdbId);
  const simklSeen = useMemo(() => {
    const seen = new Set<string>();
    for (const ep of counted) {
      const own = simklBySource.get(ep.sourceMetaId ?? "");
      if (own?.has(`${animeSeasonKey(ep)}:${ep.number}`)) seen.add(String(ep.id));
    }
    return seen;
  }, [counted, simklBySource]);
  const played = useMemo(() => ({ ...meta, id }), [meta, id]);
  const { watchedFor } = usePlayerWatched({
    meta: played,
    authKey,
    // Under the IMDb number an account counts seasons of the whole show, not this entry's own: its
    // "1:5" is season 1, also on the page of season 2. Every row brings its own number below.
    imdbId: isAnimeId(id) ? null : imdbId,
    enabled: entries.length > 0,
  });

  if (entries.length === 0) return { recap: null, settled: enabled && loaded?.id === id, ids: [] };
  const rows = recapRows(entries, (ep, entryId) => {
    const key = `${ep.season}:${ep.episode}`;
    if (watchedFor(ep, entryId, ep.imdbId ?? imdbId, false)) return true;
    // Unticked by hand counts for more than what a list service says.
    if (manualWatchedState(entryId, ep.season, ep.episode) === false) return false;
    return (
      simklSeen.has(`${entryId}:${key}`) ||
      (entryId === id && (anilistOwn.has(key) || malOwn.has(key))) ||
      !!perEntry.anilist.get(entryId)?.has(key) ||
      !!perEntry.mal.get(entryId)?.has(key)
    );
  });
  const goingRow = going ? findGoing(rows, id, going) : null;
  const recap =
    strict && !goingRow
      ? null
      : buildRecap(rows, {
          going: goingRow ? (row) => row === goingRow : undefined,
          must: strict,
          finished: !strict,
          showTexts: [meta.description],
          showArt: [meta.background, meta.poster],
        });
  return { recap, settled: true, ids: entries.map((entry) => entry.id) };
}
