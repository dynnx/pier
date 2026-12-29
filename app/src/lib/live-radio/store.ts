import { useSyncExternalStore } from "react";
import { activeProfileId } from "@/lib/active-profile-id";
import type { MusicTrack } from "@/lib/music/types";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { rememberTakenOff } from "@/lib/tv-link/own-gone";
import type { SharedStation } from "@/lib/tv-link/own-lines";
import { isStationId, radioStationId, readTags, streamAddress, type Station } from "./stations";

export const FAVORITES_KEY = "harbor.radio.favorites.v1.";
export const RECENTS_KEY = "harbor.radio.recents.v1.";
/** "off" when nobody shall count what is played here. */
export const COUNT_KEY = "harbor.radio.count.v1";
const RECENTS = 24;

export type FavoriteStation = Station & { at: number };

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const tell = () => listeners.forEach((listener) => listener());

const favoritesKey = () => FAVORITES_KEY + activeProfileId();
const recentsKey = () => RECENTS_KEY + activeProfileId();

function readSaved(raw: unknown): FavoriteStation | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  if (!isStationId(row.id) || typeof row.name !== "string" || !row.name) return null;
  return {
    id: row.id,
    name: row.name,
    url: streamAddress(row.url),
    logo: streamAddress(row.logo),
    country: typeof row.country === "string" ? row.country : "",
    language: typeof row.language === "string" ? row.language : "",
    tags: readTags(row.tags),
    at: typeof row.at === "number" ? row.at : 0,
  };
}

/** Null when the text can't be read: that is not the same as empty. */
function parse(text: string | null): FavoriteStation[] | null {
  if (text === null) return [];
  try {
    const list: unknown = JSON.parse(text);
    if (!Array.isArray(list)) return null;
    return list.flatMap((row) => readSaved(row) ?? []);
  } catch {
    return null;
  }
}

const cache = new Map<string, { text: string | null; list: FavoriteStation[] }>();
function read(key: string): FavoriteStation[] {
  const text = localStorage.getItem(key);
  const held = cache.get(key);
  if (held && held.text === text) return held.list;
  const list = parse(text) ?? [];
  cache.set(key, { text, list });
  return list;
}

function write(key: string, list: FavoriteStation[]): boolean {
  const kept = setItemWithRecovery(key, JSON.stringify(list));
  if (kept) tell();
  return kept;
}

export const favoriteStations = (): FavoriteStation[] => read(favoritesKey());
export const recentStations = (): FavoriteStation[] => read(recentsKey());

export const useFavoriteStations = (): FavoriteStation[] =>
  useSyncExternalStore(subscribe, favoriteStations, favoriteStations);
export const useRecentStations = (): FavoriteStation[] =>
  useSyncExternalStore(subscribe, recentStations, recentStations);

export function useStationFavorite(id: string): boolean {
  const get = () => id !== "" && favoriteStations().some((station) => station.id === id);
  return useSyncExternalStore(subscribe, get, get);
}

/** False when it could not be kept. */
export function toggleStationFavorite(station: Station): boolean {
  const key = favoritesKey();
  // What can't be read is not written over: the stations in it may still be saved.
  if (parse(localStorage.getItem(key)) === null) return false;
  const list = favoriteStations();
  if (!list.some((held) => held.id === station.id))
    return write(key, [{ ...station, at: Date.now() }, ...list]);
  if (
    !write(
      key,
      list.filter((held) => held.id !== station.id),
    )
  )
    return false;
  rememberTakenOff(key, station.id);
  return true;
}

let started: Station | null = null;
/** The player only knows a song: what else the directory said is kept for it here. */
export const noteStartedStation = (station: Station): void => void (started = station);

/** The station a playing track is, with all that is known of it here. */
export function stationOfTrack(track: MusicTrack): Station {
  const id = radioStationId(track);
  if (started?.id === id) return started;
  return (
    recentStations().find((station) => station.id === id) ??
    favoriteStations().find((station) => station.id === id) ?? {
      id,
      name: track.title,
      url: track.playbackUrl ?? "",
      logo: track.artwork,
      country: "",
      language: "",
      tags: [],
    }
  );
}

export function rememberStation(station: Station): void {
  const rest = recentStations().filter((held) => held.id !== station.id);
  write(recentsKey(), [{ ...station, at: Date.now() }, ...rest].slice(0, RECENTS));
}

export const forgetRecentStations = (): void => void write(recentsKey(), []);

/**
 * Where the directory says that the saved stations are now: a stream moves now and then. The rest
 * stays as it was saved, or two devices would keep telling each other a new name.
 */
export function refreshSavedStations(fresh: readonly Station[]): void {
  const byId = new Map(fresh.map((station) => [station.id, station]));
  for (const key of [favoritesKey(), recentsKey()]) {
    const list = read(key);
    const next = list.map((held) => {
      const now = byId.get(held.id);
      return now ? { ...held, url: now.url, logo: now.logo || held.logo } : held;
    });
    if (JSON.stringify(next) !== JSON.stringify(list)) write(key, next);
  }
}

export const countsPlays = (): boolean => localStorage.getItem(COUNT_KEY) !== "off";
export function setCountsPlays(on: boolean): void {
  if (on) localStorage.removeItem(COUNT_KEY);
  else setItemWithRecovery(COUNT_KEY, "off");
  tell();
}
export const useCountsPlays = (): boolean =>
  useSyncExternalStore(subscribe, countsPlays, countsPlays);

/** The favorites for the sync, or null when they can't be read. */
export function stationsToSync(): { key: string; held: FavoriteStation[] } | null {
  const key = favoritesKey();
  const held = parse(localStorage.getItem(key));
  return held && { key, held };
}

/** Favorites another device added or took off (null). The address comes from the directory later. */
export function placeSyncedStations(
  changes: Record<string, { station: SharedStation | null; at: number }>,
): boolean {
  const store = stationsToSync();
  if (!store) return false;
  const held = new Map(store.held.map((station) => [station.id, station]));
  for (const [id, { station, at }] of Object.entries(changes)) {
    const old = held.get(id);
    if (!station) held.delete(id);
    else if (isStationId(id))
      held.set(id, {
        id,
        url: old?.url ?? "",
        logo: old?.logo ?? "",
        ...station,
        at,
      });
  }
  return write(
    store.key,
    [...held.values()].sort((a, b) => b.at - a.at),
  );
}

if (typeof window !== "undefined") {
  window.addEventListener("harbor:profiles-updated", tell);
  window.addEventListener("harbor:active-profile-changed", tell);
}
