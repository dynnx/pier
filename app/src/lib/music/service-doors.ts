import { queueTrackKey } from "./queue-order";
import {
  SPOTIFY_LIKED_ID,
  type MusicService,
  type ServiceCollection,
  type ServiceLast,
} from "./service-last";
import type { MusicCatalogRow, MusicConnection, MusicTrack } from "./types";

/** What one of the two large boxes at the top of For you shows. */
export type ServiceDoor =
  | { service: MusicService; state: "off" | "signin" | "loading" | "empty" | "error" }
  | {
      service: MusicService;
      state: "ready";
      item: ServiceCollection;
      /** The picture half behind the first one. */
      behind: ServiceCollection | null;
      why: "last" | "list" | "liked" | "album";
      songs: number | null;
      /** The song to go on with, counted from one. */
      stoppedAt: number | null;
    };

const isCollection = (item: MusicCatalogRow["items"][number]): item is ServiceCollection =>
  item.kind === "album" || item.kind === "playlist";

/** Every list and album of a service, in the order of its rows, each once. */
function collectionsOf(rows: readonly MusicCatalogRow[], service: MusicService) {
  const seen = new Set<string>();
  return rows
    .flatMap((row) => row.items)
    .filter(isCollection)
    .filter((item) => item.connectorId === service && !seen.has(item.id) && seen.add(item.id));
}

const hasPicture = (item: ServiceCollection) =>
  item.kind === "album" ? !!item.artwork : item.artwork.some(Boolean);

/**
 * What was listened to last comes first. With nothing played yet, Apple Music opens on the newest
 * album and Spotify on the first list, or on the liked songs of somebody without lists.
 */
export function serviceDoor(
  service: MusicService,
  connection: Pick<MusicConnection, "status"> | undefined,
  rows: readonly MusicCatalogRow[],
  rowsStatus: "idle" | "loading" | "ready" | "error",
  last: ServiceLast | undefined,
  likedName: string,
): ServiceDoor | null {
  if (!connection || connection.status === "unavailable") return null;
  if (connection.status === "disconnected") return { service, state: "off" };
  if (connection.status === "error") return { service, state: "signin" };
  const all = collectionsOf(rows, service);
  const liked = rows.find((row) => row.id === "spotify:home:saved-tracks" && row.items.length > 0);
  const likedList: ServiceCollection | null =
    service === "spotify" && liked
      ? {
          kind: "playlist",
          id: SPOTIFY_LIKED_ID,
          connectorId: service,
          name: likedName,
          artwork: [
            ...new Set(
              liked.items.flatMap((item) =>
                item.kind === "track" && item.artwork ? [item.artwork] : [],
              ),
            ),
          ].slice(0, 4),
        }
      : null;
  const albums = all.filter((item) => item.kind === "album");
  const lists = all.filter((item) => item.kind === "playlist");
  const first =
    service === "applemusic"
      ? (albums[0] ?? lists[0] ?? null)
      : (lists[0] ?? likedList ?? albums[0] ?? null);
  // The service knows the name and picture of a list better than the note from the last time.
  const item = last
    ? (all.find((entry) => entry.id === last.item.id) ??
      (last.item.id === SPOTIFY_LIKED_ID ? likedList : null) ??
      last.item)
    : first;
  if (!item)
    return {
      service,
      state: rowsStatus === "error" ? "error" : rowsStatus === "ready" ? "empty" : "loading",
    };
  const songs = item.trackCount ?? last?.total ?? null;
  const place = last?.index === null || last?.index === undefined ? null : last.index + 1;
  return {
    service,
    state: "ready",
    item,
    behind: all.find((entry) => entry.id !== item.id && hasPicture(entry)) ?? null,
    why: last ? "last" : item.id === SPOTIFY_LIKED_ID ? "liked" : item.kind === "album" ? "album" : "list",
    songs,
    // Stopped at the very first song is the same as not having begun.
    stoppedAt: place !== null && place > 1 && (songs === null || place <= songs) ? place : null,
  };
}

/** Where to go on: the same song, even when the list has moved since. */
export function resumeTrack(
  tracks: readonly MusicTrack[],
  last: ServiceLast | undefined,
  item: ServiceCollection,
): MusicTrack | undefined {
  if (!last || last.item.id !== item.id) return tracks[0];
  return (
    tracks.find((track) => queueTrackKey(track) === last.trackKey) ??
    tracks[last.index ?? 0] ??
    tracks[0]
  );
}
