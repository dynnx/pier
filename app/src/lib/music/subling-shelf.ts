import { APPLE_MUSIC } from "./apple-music";
import {
  albumTracks,
  artistTop,
  catalogPlaylistTracks,
  loadConnectorLibrary,
  searchTyped,
} from "./catalog";
import { listMusicPlaylists } from "./library";
import { getMusicState } from "./player";
import { queueTrackKey } from "./queue-order";
import { loadSpotifyLibraryPage } from "./spotify-library";
import type { MusicAlbumRef, MusicArtistRef, MusicPlaylistRef, MusicTrack } from "./types";

/** The library as the panel of Subling's lyrics page asks for it (public/subling-music/spicetify/player.js). */

type Thing = {
  kind: string;
  uri: string;
  name: string;
  by?: string;
  image?: string;
  count?: number;
};
type Source = {
  /** The songs from `offset`; null when that was the end. */
  more(offset: number): Promise<{ tracks: MusicTrack[]; next: number | null; total?: number }>;
  songs: MusicTrack[];
  next: number | null;
  total?: number;
  job?: Promise<void>;
};

const LIKED = "spotify:collection:tracks";
const MOST_PAGES = 20;
const FIRST_SONGS = 100;
/** Enough for a very long list without one press turning into endless requests. */
const MOST_SONGS = 10_000;

const once = (load: () => Promise<MusicTrack[]>): Source["more"] => {
  return async () => ({ tracks: await load(), next: null });
};

export class SublingShelf {
  playingFrom = "";
  private likedOf: MusicTrack[] | null = null;
  private readonly tracks = new Map<string, MusicTrack>();
  private readonly sources = new Map<string, Source>();

  uriOf(track: MusicTrack): string {
    return `pier:track:${queueTrackKey(track)}`;
  }

  row(track: MusicTrack) {
    const uri = this.uriOf(track);
    this.tracks.set(uri, track);
    return {
      kind: "track",
      uri,
      uid: uri,
      title: track.title,
      artist: track.artist,
      image: track.artwork,
      ms: Math.round((track.durationSeconds || 0) * 1000),
      off: false,
    };
  }

  trackOf(row: unknown): MusicTrack | undefined {
    return this.tracks.get(String((row as { uri?: unknown } | null)?.uri));
  }

  private keep(uri: string, more: Source["more"]): string {
    // A list opened again is read again: it may have changed since.
    this.sources.set(uri, { more, songs: [], next: 0 });
    return uri;
  }

  private playlist(item: MusicPlaylistRef): Thing {
    return {
      kind: "playlist",
      uri: this.keep(
        `pier:playlist:${item.connectorId}:${item.id}`,
        once(() => catalogPlaylistTracks(item)),
      ),
      name: item.name,
      by: item.subtitle ?? "",
      image: item.artwork[0],
      count: item.trackCount,
    };
  }

  private album(item: MusicAlbumRef): Thing {
    return {
      kind: "album",
      uri: this.keep(
        `pier:album:${item.connectorId}:${item.id}`,
        once(() => albumTracks(item)),
      ),
      name: item.title,
      by: item.artist,
      image: item.artwork,
    };
  }

  private artist(item: MusicArtistRef): Thing {
    return {
      kind: "artist",
      uri: this.keep(
        `pier:artist:${item.connectorId}:${item.id}`,
        once(() => artistTop(item)),
      ),
      name: item.name,
      image: item.artwork,
    };
  }

  async playlists(): Promise<Thing[]> {
    const [own, spotify] = await Promise.all([
      listMusicPlaylists(),
      this.spotifyPlaylists().catch(() => [] as Thing[]),
    ]);
    return [
      ...own.map((list) => ({
        kind: "playlist",
        uri: this.keep(
          `pier:own:${list.id}`,
          once(async () => list.tracks),
        ),
        name: list.name,
        image: list.tracks[0]?.artwork,
        count: list.tracks.length,
      })),
      ...spotify,
    ];
  }

  private async spotifyPlaylists(): Promise<Thing[]> {
    const things: Thing[] = [];
    let offset: number | null = 0;
    for (let page = 0; page < MOST_PAGES && offset !== null; page += 1) {
      const got = await loadSpotifyLibraryPage("playlists", offset);
      for (const list of got.playlists)
        if (list.canRead)
          things.push({
            kind: "playlist",
            uri: this.keep(`pier:spotify:${list.id}`, async (from) => {
              const next = await loadSpotifyLibraryPage("playlist", from, list.id);
              return {
                tracks: next.tracks,
                next: next.nextOffset,
                total: next.total ?? undefined,
              };
            }),
            name: list.name,
            by: list.subtitle ?? "",
            image: list.artwork[0],
            count: list.trackCount,
          });
      offset = got.nextOffset;
    }
    return things;
  }

  /** The albums saved in the Music app; Spotify's library is read by playlist and liked songs. */
  async albums(): Promise<Thing[]> {
    const rows = await loadConnectorLibrary(APPLE_MUSIC).catch(() => []);
    return rows.flatMap((row) =>
      row.items.flatMap((item) => (item.kind === "album" ? [this.album(item)] : [])),
    );
  }

  private likedOpen(): boolean {
    return this.sources.has(LIKED) && this.likedOf === getMusicState().likedTracks;
  }

  /** What was liked in Pier, then what was liked in Spotify. */
  private openLiked(): void {
    const own = (this.likedOf = getMusicState().likedTracks);
    const known = new Set(own.map(queueTrackKey));
    this.keep(LIKED, async (from) => {
      const page = await loadSpotifyLibraryPage("liked", from).catch(() => null);
      return {
        tracks: page?.tracks.filter((track) => !known.has(queueTrackKey(track))) ?? [],
        next: page?.nextOffset ?? null,
        total: page?.total == null ? undefined : page.total + own.length,
      };
    });
    this.sources.get(LIKED)!.songs = [...own];
  }

  /** Reads on until `upTo` songs are there or the list ends. */
  private async fill(uri: string, upTo: number): Promise<Source> {
    if (uri === LIKED && !this.likedOpen()) this.openLiked();
    const source = this.sources.get(uri);
    if (!source) throw new Error("This list is gone.");
    while (source.next !== null && source.songs.length < upTo) {
      const from = source.next;
      // Cleared by the read itself: whoever else waited for it would clear the next one.
      source.job ??= source
        .more(from)
        .then(({ tracks, next, total }) => {
          source.songs.push(...tracks);
          source.next = next !== null && next > from ? next : null;
          source.total = total ?? source.total;
        })
        .finally(() => {
          source.job = undefined;
        });
      await source.job;
    }
    return source;
  }

  async songs(uri: string, offset: number, limit: number) {
    const source = await this.fill(uri, offset + limit);
    const total =
      source.next === null ? source.songs.length : Math.max(source.total ?? 0, source.songs.length);
    return {
      items: source.songs.slice(offset, offset + limit).map((track) => this.row(track)),
      total,
    };
  }

  /** The first songs at once, then the rest as they are read, until `rest` says no. */
  async play(
    uri: string,
    start: (songs: MusicTrack[]) => Promise<unknown>,
    rest: (songs: MusicTrack[], before: readonly MusicTrack[]) => boolean,
  ): Promise<void> {
    const source = await this.fill(uri, FIRST_SONGS);
    const put = [...source.songs];
    await start(put);
    void (async () => {
      let more = true;
      while (more && put.length < MOST_SONGS) {
        const { songs } = await this.fill(uri, put.length + 1);
        const fresh = songs.slice(put.length);
        more = fresh.length > 0 && this.sources.get(uri) === source && rest(fresh, put);
        put.push(...fresh);
      }
    })().catch(() => {});
  }

  async search(query: string) {
    const found = await searchTyped(query, 24);
    return {
      tracks: found.tracks.map((track) => this.row(track)),
      artists: found.artists.slice(0, 6).map((item) => this.artist(item)),
      albums: found.albums.slice(0, 8).map((item) => this.album(item)),
      playlists: found.playlists.slice(0, 8).map((item) => this.playlist(item)),
    };
  }
}
