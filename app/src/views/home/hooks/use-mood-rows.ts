import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useHideAnimeRows } from "@/lib/anime-hide";
import type { Meta } from "@/lib/cinemeta";
import { buildExclusionSets, isExcluded } from "@/lib/feed/exclude";
import { getDownvotedIds, subscribePrefs } from "@/lib/feed/preferences";
import { isQueueItemHidden } from "@/lib/feed/skipped";
import { MOOD_MORE_ROW, MOOD_ROW } from "@/lib/home-defaults";
import { leftToWatch } from "@/lib/home-finished";
import { homeMoment, loadMood, moodsFor, type Moment } from "@/lib/home-moods";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import type { LibraryItem } from "@/lib/stremio";
import type { HomeRow } from "../home-types";

const FEWEST = 5;
/** Away for less than this and Home is still the one they were looking at. */
const AWAY_MS = 10 * 60_000;
const NAMES = [
  [MOOD_ROW, "For this time of day"],
  [MOOD_MORE_ROW, "More for this time of day"],
] as const;

const LOADED = new Map<string, Meta[]>();
const dislikedKey = () => [...getDownvotedIds()].sort().join("\n");

/**
 * The moment Home was opened. It stays while somebody looks, and is read again only when Home
 * opens after a while on another page or behind another window, or when Home is pressed again.
 */
function useHomeMoment(active: boolean, resetTick: number): Moment {
  const [moment, setMoment] = useState(() => homeMoment(new Date()));
  const leftAt = useRef<number | null>(null);
  const firstTick = useRef(resetTick);
  useEffect(() => {
    const look = () => {
      const seen = active && document.visibilityState !== "hidden";
      if (!seen) leftAt.current ??= Date.now();
      else {
        if (leftAt.current != null && Math.abs(Date.now() - leftAt.current) >= AWAY_MS)
          setMoment(homeMoment(new Date()));
        leftAt.current = null;
      }
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [active]);
  useEffect(() => {
    if (firstTick.current === resetTick) return;
    firstTick.current = resetTick;
    setMoment(homeMoment(new Date()));
  }, [resetTick]);
  return moment;
}

/**
 * One or two rows that suit the time of day and the weekend. `listed` keeps them in "Customize
 * home", empty; only a `wanted` one loads anything.
 */
export function useMoodRows(
  cwItems: LibraryItem[],
  {
    listed,
    wanted,
    active,
    resetTick,
    watched,
  }: {
    listed: boolean;
    wanted: [boolean, boolean];
    active: boolean;
    resetTick: number;
    watched: (meta: Meta) => boolean;
  },
): HomeRow[] {
  const t = useT();
  const { settings } = useSettings();
  const { tmdbKey, region, uiLanguage } = settings;
  const moment = useHomeMoment(active, resetTick);
  const moods = useMemo(() => moodsFor(moment), [moment]);
  const [loads, setLoads] = useState(0);
  const disliked = useSyncExternalStore(subscribePrefs, dislikedKey, dislikedKey);
  const cacheKey = (id: string) => [id, moment.day, region, uiLanguage ?? "", !!tmdbKey].join("|");
  const [first, second] = wanted;

  useEffect(() => {
    if (!active) return;
    moods.forEach((mood, i) => {
      const at = cacheKey(mood.id);
      if (!(i === 0 ? first : second) || LOADED.has(at)) return;
      void loadMood(mood, tmdbKey, moment.day)
        .then((metas) => {
          // Nothing found is often a lost connection: opening Home again asks again.
          if (metas.length === 0) return;
          LOADED.set(at, metas);
          setLoads((n) => n + 1);
        })
        .catch(() => {});
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, moods, first, second, tmdbKey, region, uiLanguage]);

  const pool = useMemo(() => {
    const sets = buildExclusionSets();
    const leaveOut = (meta: Meta) =>
      isExcluded(meta, sets) || isQueueItemHidden(meta.id) || watched(meta);
    const ids = new Set<string>();
    return moods.map((mood, i) => {
      const loaded = (i === 0 ? first : second) ? LOADED.get(cacheKey(mood.id)) : undefined;
      const metas = leftToWatch(loaded ?? [], cwItems, leaveOut).filter(({ id }) => !ids.has(id));
      for (const { id } of metas) ids.add(id);
      return { id: mood.id, metas };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moods, loads, cwItems, watched, disliked, first, second, tmdbKey, region, uiLanguage]);
  const shown = useHideAnimeRows(pool);

  return useMemo<HomeRow[]>(() => {
    if (!listed) return [];
    return NAMES.map(([key, name], i) => {
      // A row that is all hidden anime is not in the list, so the places are not the same.
      const metas = shown.find(({ id }) => id === moods[i].id)?.metas ?? [];
      const enough = metas.length >= FEWEST;
      return {
        key,
        type: moods[i].type,
        name: enough ? t(moods[i].title) : name,
        metas: enough ? metas : [],
        page: 1,
        hasMore: false,
        noDedup: true,
      };
    });
  }, [listed, shown, moods, t]);
}
