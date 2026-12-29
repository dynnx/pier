import { useEffect, useMemo, useState } from "react";
import type { Addon } from "@/lib/addons";
import { useAuth } from "@/lib/auth";
import { cinemetaEnabled, type Meta } from "@/lib/cinemeta";
import type { Title } from "@/lib/own-channels/build";
import { searchAll, searchCinemeta } from "@/lib/search";
import { searchAddonCatalogs } from "@/lib/search-addons";
import { createSearchAddons } from "@/lib/search-addon-list";
import { useKidTitles } from "@/lib/use-kids-rating";

const WAIT_MS = 260;
const MOST = 24;
const NONE: Meta[] = [];

export const titleOf = (meta: Meta): Title => ({
  id: meta.id,
  type: meta.type === "movie" ? "movie" : "series",
  name: meta.name,
  poster: meta.poster,
});

/** Without TMDB (or when it knows nothing): the add-ons somebody has, then Cinemeta. */
async function elsewhere(addons: Promise<Addon[]>, wanted: string): Promise<Meta[]> {
  const own = await searchAddonCatalogs(await addons.catch(() => []), wanted);
  if (own.movies.length || own.series.length) return [...own.movies, ...own.series];
  if (!cinemetaEnabled()) return NONE;
  const known = await searchCinemeta(wanted);
  return [...known.movies, ...known.series];
}

/** Films and shows by name, for a child only what suits their age. */
export function useTitleSearch(
  query: string,
  tmdbKey: string,
): { hits: Meta[]; state: "idle" | "loading" | "ready" | "failed" } {
  const wanted = query.trim();
  const { authKey } = useAuth();
  const [addons] = useState(createSearchAddons);
  const [found, setFound] = useState<{ wanted: string; hits: Meta[] | null } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let here = true;
    const timer = window.setTimeout(() => {
      searchAll(tmdbKey, wanted)
        .then(async ({ movies, series, anime }) => {
          const shows = (anime ?? []).map((one): Meta => ({
            id: one.kitsuId ? `kitsu:${one.kitsuId}` : `mal:${one.malId}`,
            type: "series",
            name: one.name,
            poster: one.poster ?? undefined,
            releaseInfo: one.year ?? undefined,
          }));
          const known = [...(movies ?? []), ...(series ?? []), ...shows];
          if (!here) return;
          const hits = known.length ? known : await elsewhere(addons.get(authKey), wanted);
          if (here) setFound({ wanted, hits: hits.slice(0, MOST) });
        })
        .catch(() => here && setFound({ wanted, hits: null }));
    }, WAIT_MS);
    return () => {
      here = false;
      window.clearTimeout(timer);
    };
  }, [wanted, tmdbKey, addons, authKey]);
  const all = useMemo(() => found?.hits ?? NONE, [found]);
  const fit = useKidTitles(all);
  if (!wanted) return { hits: NONE, state: "idle" };
  if (found?.wanted !== wanted || !fit) return { hits: fit ?? NONE, state: "loading" };
  const failed = !found.hits || (!found.hits.length && navigator.onLine === false);
  return { hits: fit, state: failed ? "failed" : "ready" };
}
