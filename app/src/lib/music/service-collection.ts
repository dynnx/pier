import { albumTracks, catalogPlaylistTracks } from "./catalog";
import { registerMusicCatalogOrigin, registerMusicQueueOrigin } from "./playback-origin";
import { queueTrackKey } from "./queue-order";
import { SPOTIFY_LIKED_ID, type ServiceCollection } from "./service-last";
import { loadSpotifyLibraryPage } from "./spotify-library";
import type { MusicTrack } from "./types";

const MOST_PAGES = 20;

/**
 * The songs of a list or album, and how to say where the queue made of them came from. The liked
 * songs can be many thousands: they are read up to the song to go on with, and the queue asks for
 * the rest when it gets there.
 */
export async function loadServiceCollection(
  item: ServiceCollection,
  until?: string,
  isCurrent: () => boolean = () => true,
): Promise<{ tracks: MusicTrack[]; register: (tracks: MusicTrack[]) => void }> {
  if (item.kind === "album")
    return {
      tracks: await albumTracks(item),
      register: (tracks) => registerMusicCatalogOrigin(item, tracks),
    };
  if (item.id !== SPOTIFY_LIKED_ID)
    return {
      tracks: await catalogPlaylistTracks(item, isCurrent),
      register: (tracks) => registerMusicCatalogOrigin(item, tracks),
    };
  const tracks: MusicTrack[] = [];
  let next: number | null = 0;
  for (let page = 0; next !== null && page < MOST_PAGES && isCurrent(); page += 1) {
    const offset: number = next;
    const read = await loadSpotifyLibraryPage("liked", offset);
    tracks.push(...read.tracks);
    next = read.nextOffset !== null && read.nextOffset > offset ? read.nextOffset : null;
    if (!until || tracks.some((track) => queueTrackKey(track) === until)) break;
  }
  return {
    tracks,
    register: (queue) =>
      registerMusicQueueOrigin(queue, {
        kind: "spotify",
        id: SPOTIFY_LIKED_ID,
        name: item.name,
        collection: "liked",
        nextOffset: next,
      }),
  };
}
