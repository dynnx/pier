import { ownMusicList } from "./own-list";
import { getMusicPlaybackOrigin, type MusicPlaybackOrigin } from "./playback-origin";
import { queueTrackKey } from "./queue-order";
import type { MusicAlbumRef, MusicPlayerState, MusicPlaylistRef } from "./types";

/** The two services with a place of their own at the top of For you. */
export type MusicService = "spotify" | "applemusic";
export const MUSIC_SERVICES: readonly MusicService[] = ["spotify", "applemusic"];
export const SPOTIFY_LIKED_ID = "spotify:liked";

export type ServiceCollection =
  | ({ kind: "album" } & MusicAlbumRef)
  | ({ kind: "playlist" } & MusicPlaylistRef);

/** What somebody listened to last in one service, and how far they got. */
export type ServiceLast = {
  service: MusicService;
  item: ServiceCollection;
  /** The song they stopped at, to find it again when the list has changed. */
  trackKey: string;
  /** Its place in the list, unless the songs were shuffled. */
  index: number | null;
  /** How many songs the list has, as far as it was read to the end. */
  total: number | null;
  at: number;
};

const isService = (value: unknown): value is MusicService =>
  MUSIC_SERVICES.includes(value as MusicService);
const count = (value: unknown): number | null =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null;

export function parseServiceLast(held: unknown): ServiceLast[] {
  if (!Array.isArray(held)) return [];
  const seen = new Set<string>();
  const out: ServiceLast[] = [];
  for (const entry of held as Array<Partial<ServiceLast> | null>) {
    const item = entry?.item as ServiceCollection | undefined;
    if (!entry || !isService(entry.service) || seen.has(entry.service) || !item?.id) continue;
    if (item.connectorId !== entry.service || typeof entry.trackKey !== "string") continue;
    if (item.kind === "playlist" ? !item.name || !Array.isArray(item.artwork) : !item.title)
      continue;
    if (item.kind !== "playlist" && item.kind !== "album") continue;
    seen.add(entry.service);
    out.push({
      service: entry.service,
      item,
      trackKey: entry.trackKey,
      index: count(entry.index),
      total: count(entry.total),
      at: typeof entry.at === "number" ? entry.at : 0,
    });
  }
  return out;
}

const COVERS = 4;

function collectionOf(
  origin: MusicPlaybackOrigin,
  queue: MusicPlayerState["queue"],
): ServiceCollection | null {
  if (origin?.kind === "catalog")
    return origin.item.kind === "album" || origin.item.kind === "playlist" ? origin.item : null;
  if (origin?.kind !== "spotify") return null;
  const artwork = [...new Set(queue.map((track) => track.artwork).filter(Boolean))];
  return {
    kind: "playlist",
    id: origin.collection === "liked" ? SPOTIFY_LIKED_ID : origin.id,
    connectorId: "spotify",
    name: origin.name,
    artwork: artwork.slice(0, COVERS),
  };
}

/** The entry for what plays now, or null when it is not a list or album of the two services. */
export function serviceLastOf(
  state: Pick<MusicPlayerState, "current" | "queue" | "queueIndex">,
  origin: MusicPlaybackOrigin,
  shuffled: boolean,
  now = Date.now(),
): ServiceLast | null {
  const item = collectionOf(origin, state.queue);
  if (!state.current || !item || !isService(item.connectorId)) return null;
  const complete = origin?.kind !== "spotify" || origin.nextOffset === null;
  return {
    service: item.connectorId,
    item,
    trackKey: queueTrackKey(state.current),
    index: shuffled || state.queueIndex < 0 ? null : state.queueIndex,
    total: complete ? state.queue.length : null,
    at: now,
  };
}

const same = (a: ServiceLast | undefined, b: ServiceLast) =>
  a !== undefined &&
  a.item.kind === b.item.kind &&
  a.item.id === b.item.id &&
  a.trackKey === b.trackKey &&
  a.index === b.index &&
  a.total === b.total;

const list = ownMusicList("service-last", "harbor.music.service-last.v1", parseServiceLast);
export const hydrateServiceLast = list.hydrate;
export const subscribeServiceLast = list.subscribe;
export const getServiceLast = list.get;

export function noteServicePlayback(
  state: Pick<MusicPlayerState, "current" | "queue" | "queueIndex" | "phase">,
  origin: MusicPlaybackOrigin,
  shuffled: boolean,
): void {
  // A song that is only ready to go on, as after a start, was noted when it played.
  if (state.phase !== "playing") return;
  const next = serviceLastOf(state, origin, shuffled);
  if (!next || same(list.get().find((entry) => entry.service === next.service), next)) return;
  list.change((held) => [next, ...held.filter((entry) => entry.service !== next.service)]);
}

let following = false;
/** Keeps the note up to date for as long as the app runs. */
export async function followServicePlayback(): Promise<void> {
  if (following) return;
  following = true;
  const [{ getMusicState, subscribeMusic }, { getMusicTransport }] = await Promise.all([
    import("./player"),
    import("./transport"),
  ]);
  void hydrateServiceLast().catch(() => {});
  let seen: MusicPlayerState["current"] = null;
  let playing = false;
  let length = -1;
  subscribeMusic(() => {
    const state = getMusicState();
    const now = state.phase === "playing";
    // The position changes several times a second; only another song or list matters here.
    if (state.current === seen && now === playing && state.queue.length === length) return;
    seen = state.current;
    playing = now;
    length = state.queue.length;
    noteServicePlayback(state, getMusicPlaybackOrigin(), getMusicTransport().shuffle);
  });
}
