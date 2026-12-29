import { useMemo, useSyncExternalStore } from "react";
import { musicArtistKey } from "./liked-artists";
import { ownMusicList } from "./own-list";
import type { MusicArtistRef, MusicTrack } from "./types";

const KEY = "harbor.music.artist-blocks.v1";

export type MusicArtistBlockMode = "play" | "show";

export type MusicArtistBlock = {
  key: string;
  name: string;
  match: string;
  play: boolean;
  show: boolean;
};

type Identity = Pick<MusicArtistRef, "musicBrainzId" | "id" | "connectorId" | "name">;

export function artistMatchKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}

const list = ownMusicList(
  "artist-blocks",
  KEY,
  (held): MusicArtistBlock[] =>
    Array.isArray(held)
      ? held.filter(
          (entry): entry is MusicArtistBlock =>
            !!entry && typeof entry.key === "string" && typeof entry.match === "string",
        )
      : [],
  { kidsToo: true },
);

export const hydrateArtistBlockStore = list.hydrate;
export const subscribeArtistBlocks = list.subscribe;
export const getArtistBlocks = list.get;

export function isArtistBlocked(artist: Identity, mode: MusicArtistBlockMode): boolean {
  const key = musicArtistKey(artist);
  const match = artistMatchKey(artist.name);
  return list.get().some((entry) => (entry.key === key || entry.match === match) && entry[mode]);
}

export function toggleArtistBlock(artist: Identity, mode: MusicArtistBlockMode): void {
  const key = musicArtistKey(artist);
  const match = artistMatchKey(artist.name);
  const same = (entry: MusicArtistBlock) => entry.key === key || entry.match === match;
  const on = !list.get().find(same)?.[mode];
  list.change((blocks) => {
    const found = blocks.find(same);
    const next = found
      ? blocks.map((entry) => (entry === found ? { ...entry, [mode]: on } : entry))
      : [{ key, name: artist.name, match, play: false, show: false, [mode]: on }, ...blocks];
    return next.filter((entry) => entry.play || entry.show);
  });
}

function hiddenNames(mode: MusicArtistBlockMode): Set<string> {
  const names = new Set<string>();
  for (const entry of list.get()) if (entry[mode]) names.add(entry.match);
  return names;
}

export function filterBlockedTracks<T extends Pick<MusicTrack, "artist">>(
  tracks: readonly T[],
  mode: MusicArtistBlockMode,
): T[] {
  const names = hiddenNames(mode);
  if (names.size === 0) return tracks as T[];
  return tracks.filter((track) => !names.has(artistMatchKey(track.artist ?? "")));
}

export function useArtistBlock(
  artist: Identity | null | undefined,
  mode: MusicArtistBlockMode,
): boolean {
  return useSyncExternalStore(
    subscribeArtistBlocks,
    () => (artist ? isArtistBlocked(artist, mode) : false),
    () => false,
  );
}

export function useBlockedArtistFilter<T extends Pick<MusicTrack, "artist">>(
  tracks: readonly T[],
  mode: MusicArtistBlockMode,
): T[] {
  const version = useSyncExternalStore(subscribeArtistBlocks, getArtistBlocks, getArtistBlocks);
  return useMemo(() => filterBlockedTracks(tracks, mode), [tracks, mode, version]);
}
