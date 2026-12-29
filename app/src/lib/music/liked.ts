import type { MusicTrack } from "./types";

export function likedIdsFor(track: MusicTrack | null | undefined): string[] {
  if (!track) return [];
  const out = [track.id];
  const origin = track.collectionOrigin?.id;
  if (origin && origin !== track.id) out.push(origin);
  return out.filter(Boolean);
}

export function isMusicLiked(
  likedIds: readonly string[],
  track: MusicTrack | null | undefined,
): boolean {
  if (!track || likedIds.length === 0) return false;
  const ids = new Set(likedIds);
  return likedIdsFor(track).some((id) => ids.has(id));
}

/** The saved song as the page it was found on knows it, not as the upload that happened to play. */
export function likedUnderFirstId(track: MusicTrack): MusicTrack {
  const origin = track.collectionOrigin;
  if (!origin?.id || !origin.connectorId || origin.id === track.id) return track;
  const prefix = `${origin.connectorId}:`;
  return {
    ...track,
    id: origin.id,
    connectorId: origin.connectorId,
    sourceId:
      origin.sourceId ??
      (origin.id.startsWith(prefix) ? origin.id.slice(prefix.length) : origin.id),
    playbackUrl: undefined,
    quality: undefined,
    title: origin.title || track.title,
    artist: origin.artist || track.artist,
    artwork: origin.artwork || track.artwork,
    collectionOrigin: undefined,
  };
}

/** Every saved entry of this song: the page and the player know it under different ids. */
export function likedEntriesOf(
  track: MusicTrack,
  likedTracks: readonly MusicTrack[],
): { ids: Set<string>; tracks: MusicTrack[] } {
  const own = new Set(likedIdsFor(track));
  const same = likedTracks.filter((item) => likedIdsFor(item).some((id) => own.has(id)));
  const byId = new Map<string, MusicTrack>();
  for (const item of [track, ...same]) {
    for (const entry of [item, likedUnderFirstId(item)])
      if (!byId.has(entry.id)) byId.set(entry.id, entry);
    for (const id of likedIdsFor(item)) own.add(id);
  }
  return { ids: own, tracks: [...byId.values()] };
}
