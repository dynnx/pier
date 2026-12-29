import { useEffect, useState } from "react";
import { loadErrorText } from "@/lib/load-error";
import { isAdultAddon, listAddons, listRising, type SAAddon } from "./stremio-addons";

export type CommunityPicks = "trending" | "stars" | "createdAt";

/** The first two dozen Stremio add-ons of the public index, by what counts most right now. */
export function useCommunityPicks(
  sort: CommunityPicks,
  showAdult: boolean,
): { items: SAAddon[] | null; error: string | null } {
  const [items, setItems] = useState<SAAddon[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setItems(null);
    setError(null);
    const nsfw: "exclude" | undefined = showAdult ? undefined : "exclude";
    const topRated = () =>
      listAddons({ limit: 40, sort_by: "stars", order: "desc", nsfw }).then((r) => r.addons);
    const load: Promise<SAAddon[]> =
      sort === "trending"
        ? listRising()
            .then((r) => (r.length ? r : topRated()))
            .catch(topRated)
        : sort === "stars"
          ? topRated()
          : listAddons({ limit: 40, sort_by: sort, order: "desc", nsfw }).then((r) => r.addons);
    load
      .then((addons) => {
        if (cancelled) return;
        const clean = showAdult ? addons : addons.filter((a) => !isAdultAddon(a));
        setItems(clean.slice(0, 24));
      })
      .catch((e) => {
        if (cancelled) return;
        setError(loadErrorText(e, ""));
      });
    return () => {
      cancelled = true;
    };
  }, [sort, showAdult]);

  return { items, error };
}

/**
 * The best rated Stremio add-ons of the public index, for a short list of each kind.
 * Without an answer there is nothing: the list above it says so already.
 */
export function useCommunityKinds(showAdult: boolean): SAAddon[] {
  const [items, setItems] = useState<SAAddon[]>([]);
  useEffect(() => {
    let cancelled = false;
    // The same request as the one for all add-ons in store.ts, so it is answered from the cache.
    listAddons({ limit: 200, sort_by: "stars", order: "desc" })
      .then(({ addons }) => {
        if (!cancelled) setItems(showAdult ? addons : addons.filter((a) => !isAdultAddon(a)));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [showAdult]);
  return items;
}
