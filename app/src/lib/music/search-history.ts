import { useSyncExternalStore } from "react";
import { activeProfileIsPrimary, activeScopedProfileId } from "@/lib/active-profile-id";
import { readMusicPreference, writeMusicPreference } from "./preferences";
import type { MusicCatalogItem } from "./types";
import { isPastedLink } from "@/lib/torrent/magnet";

export type MusicSearchHistoryEntry = {
  id: string;
  query?: string;
  scope?: string | null;
  item?: Extract<MusicCatalogItem, { kind: "artist" | "album" | "track" }>;
};
/** Kept per profile, as the other searches are: what one person looked for is not shown to another. */
const KEY = "harbor.music.search-history.v1";
const LIMIT = 12;
const held = new Map<string, MusicSearchHistoryEntry[]>();
const listeners = new Set<() => void>();
export function musicSearches(): MusicSearchHistoryEntry[] {
  const id = activeScopedProfileId();
  const known = held.get(id);
  if (known) return known;
  let entries: MusicSearchHistoryEntry[] = [];
  try {
    const own = readMusicPreference(`${KEY}.${id}`);
    // The one list every profile shared before goes to the main profile.
    const saved: unknown = JSON.parse(
      own ?? (activeProfileIsPrimary() ? readMusicPreference(KEY) : null) ?? "[]",
    );
    if (Array.isArray(saved))
      entries = saved
        .filter(
          (entry) =>
            entry &&
            typeof entry.id === "string" &&
            ((typeof entry.query === "string" && !isPastedLink(entry.query)) ||
              (entry.item && ["artist", "track", "album"].includes(entry.item.kind))),
        )
        .slice(0, LIMIT);
  } catch {
    /* an unreadable list starts again */
  }
  held.set(id, entries);
  return entries;
}
export function prependMusicSearch(
  entries: MusicSearchHistoryEntry[],
  entry: MusicSearchHistoryEntry,
) {
  return [entry, ...entries.filter((current) => current.id !== entry.id)].slice(0, LIMIT);
}
function publish(next: MusicSearchHistoryEntry[]) {
  const id = activeScopedProfileId();
  held.set(id, next);
  writeMusicPreference(`${KEY}.${id}`, JSON.stringify(next));
  listeners.forEach((listener) => listener());
}
export function rememberMusicSearch(query: string, scope: string | null) {
  const trimmed = query.trim();
  if (!trimmed || isPastedLink(trimmed)) return;
  publish(
    prependMusicSearch(musicSearches(), {
      id: `query:${scope ?? ""}:${trimmed.toLowerCase()}`,
      query: trimmed,
      scope,
    }),
  );
}
export function rememberMusicSearchItem(item: MusicCatalogItem) {
  if (item.kind !== "artist" && item.kind !== "album" && item.kind !== "track") return;
  // Keep display/navigation metadata, never resolved playback URLs.
  const { kind, id, connectorId } = item;
  const saved: MusicCatalogItem =
    kind === "artist"
      ? { kind, id, connectorId, name: item.name, artwork: item.artwork, subtitle: item.subtitle }
      : kind === "album"
        ? {
            kind,
            id,
            connectorId,
            title: item.title,
            artist: item.artist,
            artwork: item.artwork,
            year: item.year,
            explicit: item.explicit,
          }
        : {
            kind,
            id,
            connectorId,
            title: item.title,
            artist: item.artist,
            artwork: item.artwork,
            album: item.album,
            explicit: item.explicit,
            durationSeconds: item.durationSeconds,
            durationLabel: item.durationLabel,
            mediaKind: item.mediaKind,
          };
  publish(prependMusicSearch(musicSearches(), { id: `${kind}:${connectorId}:${id}`, item: saved }));
}
export function removeMusicSearch(id: string) {
  publish(musicSearches().filter((entry) => entry.id !== id));
}
export function useMusicSearchHistory() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    musicSearches,
    musicSearches,
  );
}
