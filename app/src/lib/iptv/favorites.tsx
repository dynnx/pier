import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { IptvChannel } from "./types";
import { durableSetItem } from "@/lib/durable-store";

const STORAGE_KEY = "harbor.iptv.favorites.v2";
const LEGACY_KEY = "harbor.iptv.favorites.v1";
export const FAVORITES_GROUP_KEY = "__FAVORITES__";

export type StoredFavorite = {
  id: string;
  name: string;
  logo: string | null;
  group: string | null;
  url: string;
  tvgId: string | null;
  sourceId: string;
};

type FavoritesContextValue = {
  ids: ReadonlySet<string>;
  items: ReadonlyMap<string, StoredFavorite>;
  toggle: (channel: IptvChannel) => void;
  has: (channelId: string) => boolean;
  hydrate: (channels: IptvChannel[]) => void;
  removeForSource: (sourceId: string) => void;
  count: number;
};

const FavoritesContext = createContext<FavoritesContextValue | null>(null);

function sourceOf(id: string): string {
  return id.split("::")[0] ?? "";
}

function fromChannel(ch: IptvChannel): StoredFavorite {
  return {
    id: ch.id,
    name: ch.name,
    logo: ch.logo,
    group: ch.group,
    url: ch.url,
    tvgId: ch.tvgId,
    sourceId: sourceOf(ch.id),
  };
}

function readInitial(): Map<string, StoredFavorite> {
  const map = new Map<string, StoredFavorite>();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const e of parsed) {
          if (e && typeof e.id === "string") {
            map.set(e.id, {
              id: e.id,
              name: typeof e.name === "string" ? e.name : "",
              logo: typeof e.logo === "string" ? e.logo : null,
              group: typeof e.group === "string" ? e.group : null,
              url: typeof e.url === "string" ? e.url : "",
              tvgId: typeof e.tvgId === "string" ? e.tvgId : null,
              sourceId: typeof e.sourceId === "string" ? e.sourceId : sourceOf(e.id),
            });
          }
        }
      }
    }
  } catch {}
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (Array.isArray(parsed)) {
        for (const id of parsed) {
          if (typeof id === "string" && !map.has(id)) {
            map.set(id, {
              id,
              name: "",
              logo: null,
              group: null,
              url: "",
              tvgId: null,
              sourceId: sourceOf(id),
            });
          }
        }
      }
    }
  } catch {}
  return map;
}

/**
 * The favourites as their channel list has them now. A playlist keeps its id when it is changed to
 * another provider, so the name has to be the same as well. Those from before names were stored
 * have none. When a list has a channel twice, the one that was chosen counts.
 */
export function listedChannels(
  items: ReadonlyMap<string, StoredFavorite>,
  channels: Iterable<IptvChannel>,
): Map<string, IptvChannel> {
  const listed = new Map<string, IptvChannel>();
  for (const ch of channels) {
    const ex = items.get(ch.id);
    if (!ex || !ch.url || (ex.name ? ex.name !== ch.name : ex.url)) continue;
    if (!listed.has(ch.id) || ch.url === ex.url) listed.set(ch.id, ch);
  }
  return listed;
}

/** The favourites to show, by playlist and name, each as its list has it now. */
export function shownFavorites(
  items: ReadonlyMap<string, StoredFavorite>,
  sources: Array<{ id: string; name: string }>,
  lists: Iterable<{ channels: IptvChannel[] }>,
): IptvChannel[] {
  const nameById = new Map(sources.map((s) => [s.id, s.name] as const));
  const ready = [...items.values()].filter((f) => f.url);
  ready.sort((a, b) => {
    const na = nameById.get(a.sourceId) ?? a.sourceId;
    const nb = nameById.get(b.sourceId) ?? b.sourceId;
    return na.localeCompare(nb) || a.name.localeCompare(b.name);
  });
  const listed = new Map([...lists].flatMap((pl) => [...listedChannels(items, pl.channels)]));
  return ready.map((f) => {
    const group = nameById.get(f.sourceId) ?? "Favorites";
    // The list knows more than what was stored: headers, catch-up and the address of today.
    const channel = listed.get(f.id);
    if (channel) return { ...channel, group };
    return {
      id: f.id,
      tvgId: f.tvgId,
      name: f.name,
      logo: f.logo,
      group,
      url: f.url,
      catchupSource: null,
      durationSec: null,
      attrs: {},
    };
  });
}

/** A provider can move its channels, and a backup leaves addresses out: the list has the new ones. */
export function withAddresses(
  items: Map<string, StoredFavorite>,
  channels: IptvChannel[],
): Map<string, StoredFavorite> {
  let next = items;
  for (const [id, ch] of listedChannels(items, channels)) {
    if (items.get(id)?.url === ch.url) continue;
    if (next === items) next = new Map(items);
    next.set(id, fromChannel(ch));
  }
  return next;
}

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Map<string, StoredFavorite>>(() => readInitial());

  useEffect(() => {
    try {
      durableSetItem(STORAGE_KEY, JSON.stringify(Array.from(items.values())));
    } catch {}
  }, [items]);

  const toggle = useCallback((channel: IptvChannel) => {
    setItems((prev) => {
      const next = new Map(prev);
      if (next.has(channel.id)) next.delete(channel.id);
      else next.set(channel.id, fromChannel(channel));
      return next;
    });
  }, []);

  const hydrate = useCallback((channels: IptvChannel[]) => {
    setItems((prev) => withAddresses(prev, channels));
  }, []);

  const removeForSource = useCallback((sourceId: string) => {
    if (!sourceId) return;
    setItems((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const [id, fav] of prev) {
        if (fav.sourceId === sourceId || id.startsWith(`${sourceId}::`)) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const ids = useMemo(() => new Set(items.keys()), [items]);
  const has = useCallback((id: string) => items.has(id), [items]);

  const value = useMemo<FavoritesContextValue>(
    () => ({ ids, items, toggle, has, hydrate, removeForSource, count: items.size }),
    [ids, items, toggle, has, hydrate, removeForSource],
  );

  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>;
}

export function useFavorites(): FavoritesContextValue {
  const v = useContext(FavoritesContext);
  if (!v) throw new Error("useFavorites must be used within FavoritesProvider");
  return v;
}
