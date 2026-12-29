import { useEffect, useMemo, useState } from "react";
import { isNuvioProviderActive } from "@/lib/active-profile-id";
import { useChildOpen } from "@/lib/child-open";
import type { Meta } from "@/lib/cinemeta";
import { localToLibraryItem } from "@/lib/continue-watching";
import { useExternalCw } from "@/lib/feed/external-cw";
import { FINISHED_ROW, MOOD_MORE_ROW, MOOD_ROW } from "@/lib/home-defaults";
import { isRowHidden, type HomeRowCustomization } from "@/lib/home-customization";
import { listLocalCwMerged, subscribeLocalCw } from "@/lib/local-cw";
import { useMovieWatchedIds } from "@/lib/movie-watched";
import { recentlyPlayed, subscribePlayback } from "@/lib/playback-history";
import { anyProfileSharesStremioWith, useProfiles } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { peekSimklWatchedMap, simklWatchedForId } from "@/lib/simkl/list-status";
import type { LibraryItem } from "@/lib/stremio";
import { peekTraktWatched } from "@/lib/trakt/watched-keys";
import { useWatchedFlagIds } from "@/lib/watched-flag";
import { collapseWatchedKeys, isTitleWatched } from "@/lib/watched-title";
import type { HomeRow } from "@/views/home/home-types";
import { useFinishedRow } from "@/views/home/hooks/use-finished-row";
import { useMoodRows } from "@/views/home/hooks/use-mood-rows";
import { useSettledItems, useStremioLibrary } from "./use-bp-own-rows";

/** What is on screen first is loaded first. These rows come after it. */
const LATER_MS = 1_500;
const NO_ITEMS: LibraryItem[] = [];
const NONE: ReadonlyMap<string, HomeRow> = new Map();

// Home is taken down each time another page opens. What it showed stays for the way back, so
// the row stands there at once and doesn't push the others down once it is looked up again.
let kept: { who: string; row: HomeRow } | null = null;

export const bpPickRowShown = (row: HomeRow | undefined): boolean =>
  !!row && row.metas.length + (row.reads?.length ?? 0) > 0;

function useSeen(library: LibraryItem[]): (meta: Meta) => boolean {
  const flags = useWatchedFlagIds();
  const films = useMovieWatchedIds();
  const [played, setPlayed] = useState(recentlyPlayed);
  useEffect(() => subscribePlayback(() => setPlayed(recentlyPlayed())), []);
  return useMemo(() => {
    const traktKeys = collapseWatchedKeys(peekTraktWatched());
    const simkl = peekSimklWatchedMap();
    const account = new Set(
      library.filter((item) => (item.state?.flaggedWatched ?? 0) > 0).map((item) => item._id),
    );
    return (meta: Meta) =>
      isTitleWatched(meta, {
        traktKeys,
        localWatched: played,
        stremioWatched: account,
        watchedFlags: flags,
        movieWatched: films,
      }) || simklWatchedForId(simkl, meta.id).size > 0;
  }, [library, flags, films, played]);
}

function useLocalItems(sharedHidden: boolean): LibraryItem[] {
  const [version, setVersion] = useState(0);
  useEffect(() => subscribeLocalCw(() => setVersion((v) => v + 1)), []);
  return useMemo(
    () => listLocalCwMerged(sharedHidden).map(localToLibraryItem),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sharedHidden, version],
  );
}

/**
 * "Because you finished ..." and the two rows for the time of day, by their keys. The computer's
 * own lookups and the same saved layout, so a row hidden there is hidden here and asks nothing.
 * They never join the catalog rows: the hero, the Top 10 and the first ring read the first one.
 */
export function useBpPickRows(
  enabled: boolean,
  cwItems: LibraryItem[],
  layout: HomeRowCustomization,
  ready: boolean,
): ReadonlyMap<string, HomeRow> {
  const { settings } = useSettings();
  const { activeId, activeProfile, profiles } = useProfiles();
  const listed = !useChildOpen() && enabled;
  const nuvio = settings.accountProvider === "nuvio" || isNuvioProviderActive();
  const sharedHidden =
    !nuvio && settings.cwPerProfile && anyProfileSharesStremioWith(activeProfile, profiles);
  const wantsFinished =
    listed && !layout.hidden.includes("cw") && !isRowHidden(layout, FINISHED_ROW);

  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!ready || !listed) return;
    const timer = window.setTimeout(() => setActive(true), LATER_MS);
    return () => window.clearTimeout(timer);
  }, [ready, listed]);

  const library = useStremioLibrary(listed && active && !sharedHidden);
  const local = useLocalItems(sharedHidden);
  const { trakt, simkl, publicmetadb } = settings.cwSources;
  const linked = !sharedHidden && (trakt || simkl || publicmetadb);
  const external = useExternalCw(listed && active && (nuvio || linked));
  const watching = useSettledItems(listed ? cwItems : NO_ITEMS);
  const seen = useSeen(library);
  const pool = useMemo(() => [...library, ...local, ...external], [library, local, external]);

  const { row, answered } = useFinishedRow(pool, watching, {
    listed,
    wanted: wantsFinished,
    active,
    watched: seen,
  });
  const wanted = useMemo<[boolean, boolean]>(
    () => [listed && !isRowHidden(layout, MOOD_ROW), listed && !isRowHidden(layout, MOOD_MORE_ROW)],
    [listed, layout],
  );
  const moods = useMoodRows(watching, { listed, wanted, active, resetTick: 0, watched: seen });

  const who = [activeId, settings.uiLanguage, JSON.stringify(settings.hideContent)].join("|");
  const found = row[0];
  const done = active && answered;
  useEffect(() => {
    if (!wantsFinished) kept = null;
    else if (found && (done || bpPickRowShown(found)))
      kept = bpPickRowShown(found) ? { who, row: found } : null;
  }, [wantsFinished, found, done, who]);

  return useMemo(() => {
    if (!listed) return NONE;
    const before = wantsFinished && kept?.who === who ? kept.row : null;
    const first = found && (bpPickRowShown(found) || done || !before) ? found : before;
    return new Map([...(first ? [first] : []), ...moods].map((one) => [one.key, one]));
  }, [listed, wantsFinished, found, done, moods, who]);
}
