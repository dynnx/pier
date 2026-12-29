import { useSyncExternalStore } from "react";
import { ownMusicList } from "./own-list";
import { musicDestinationIdentity, uniqueMusicRecents } from "./recent-identity";
import type { MusicCatalogItem } from "./types";

export type MusicDestinationKind = "artist" | "album" | "track" | "liked";

export type MusicDestination = {
  kind: MusicDestinationKind;
  id: string;
  connectorId?: string;
  name: string;
  artist?: string;
  artwork: string;
  item?: MusicCatalogItem;
  at: number;
};

const LIMIT = 12;

const list = ownMusicList(
  "recent-destinations",
  "harbor.music.recent-destinations.v1",
  (held): MusicDestination[] =>
    Array.isArray(held)
      ? uniqueMusicRecents(
          held.filter((entry) => entry && entry.id && entry.name) as MusicDestination[],
          musicDestinationIdentity,
        ).slice(0, LIMIT)
      : [],
);
export const hydrateMusicDestinations = list.hydrate;

export function recordMusicDestination(entry: Omit<MusicDestination, "at">): void {
  const id = entry.id?.trim();
  const name = entry.name?.trim();
  if (!id || !name) return;
  const visit = { ...entry, id, name, at: Date.now() };
  list.change((visits) =>
    uniqueMusicRecents([visit, ...visits], musicDestinationIdentity).slice(0, LIMIT),
  );
}

export const musicDestinationsReady = list.ready;

export function useMusicDestinationsReady(): boolean {
  return useSyncExternalStore(list.subscribe, musicDestinationsReady, musicDestinationsReady);
}

export const getMusicDestinations = list.get;

export function useMusicDestinations(): MusicDestination[] {
  return useSyncExternalStore(list.subscribe, getMusicDestinations, getMusicDestinations);
}
