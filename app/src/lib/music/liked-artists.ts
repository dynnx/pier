import { useSyncExternalStore } from "react";
import { ownMusicList } from "./own-list";
import type { MusicArtistRef } from "./types";

const KEY = "harbor.music.liked-artists.v1";

export type LikedArtist = {
  key: string;
  id: string;
  connectorId: string;
  name: string;
  artwork?: string;
};

type ArtistIdentity = Pick<MusicArtistRef, "musicBrainzId" | "id" | "connectorId">;

export function musicArtistKey(artist: ArtistIdentity): string {
  return artist.musicBrainzId ? `mb:${artist.musicBrainzId}` : `${artist.connectorId}:${artist.id}`;
}

const list = ownMusicList("liked-artists", KEY, (held): LikedArtist[] =>
  Array.isArray(held)
    ? held.filter(
        (entry): entry is LikedArtist =>
          !!entry && typeof entry.key === "string" && typeof entry.name === "string",
      )
    : [],
);

export const hydrateLikedArtistStore = list.hydrate;
export const subscribeLikedArtists = list.subscribe;
export const getLikedArtists = list.get;

export function isArtistLiked(artist: ArtistIdentity): boolean {
  const key = musicArtistKey(artist);
  return list.get().some((entry) => entry.key === key);
}

export function toggleLikedArtist(artist: MusicArtistRef): void {
  const key = musicArtistKey(artist);
  const entry: LikedArtist = {
    key,
    id: artist.id,
    connectorId: artist.connectorId,
    name: artist.name,
    artwork: artist.artwork,
  };
  const others = (liked: LikedArtist[]) => liked.filter((one) => one.key !== key);
  list.change(isArtistLiked(artist) ? others : (liked) => [entry, ...others(liked)]);
}

export function useLikedArtist(artist: ArtistIdentity | null | undefined): boolean {
  return useSyncExternalStore(
    subscribeLikedArtists,
    () => (artist ? isArtistLiked(artist) : false),
    () => false,
  );
}

export function useLikedArtists(): LikedArtist[] {
  return useSyncExternalStore(subscribeLikedArtists, getLikedArtists, getLikedArtists);
}
