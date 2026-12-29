import { useMemo, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { MusicGlyph } from "@/components/icons/music-glyph";
import { MusicServiceLogo } from "@/components/music/music-service-logo";
import { useT } from "@/lib/i18n";
import { APPLE_MUSIC } from "@/lib/music/apple-music";
import { playlistEntry, type MusicCollectionEntry } from "@/lib/music/library-collections";
import { musicOriginName, useMusicPlaybackOrigin } from "@/lib/music/playback-origin";
import {
  filterSideEntries,
  sideEntries,
  type SideEntry,
  type SideFilter,
} from "@/lib/music/side-library";
import type { MusicCatalogItem, MusicConnection } from "@/lib/music/types";
import { useMusicPlayback } from "@/lib/music/use-music-playback";
import { MusicPlaylistCover } from "./music-playlist-cover";
import { MusicPinnedCover } from "./music-pinned-cover";
import type { MusicTabId } from "./music-tabs";
import type { useAppleLibrary } from "./use-apple-library";
import { useOwnPlaylists, useSpotifyLikedCount, useSpotifyPlaylists } from "./use-side-library";
import "./music-side.css";

const LINES: Partial<Record<MusicTabId, ReactNode>> = {
  forYou: <path d="M4 10.6 12 4l8 6.6V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />,
  explore: (
    <>
      <circle cx="12" cy="12" r="8.2" />
      <path d="m15.2 8.8-1.9 4.5-4.5 1.9 1.9-4.5z" />
    </>
  ),
  radio: (
    <>
      <circle cx="12" cy="12" r="1.7" />
      <path d="M8.3 15.7a5.2 5.2 0 0 1 0-7.4M15.7 8.3a5.2 5.2 0 0 1 0 7.4M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8" />
    </>
  ),
  sources: (
    <>
      <path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9" />
      <circle cx="15" cy="7.5" r="2" />
      <circle cx="9" cy="16.5" r="2" />
    </>
  ),
};

const PLACES: { id: MusicTabId; label: string }[] = [
  { id: "forYou", label: "nav.home" },
  { id: "explore", label: "music.tab.explore" },
  { id: "radio", label: "radio.tab" },
  { id: "sources", label: "music.tab.sources" },
];
const FILTERS: { id: SideFilter; label: string }[] = [
  { id: "playlists", label: "music.search.playlists" },
  { id: "albums", label: "music.search.albums" },
  { id: "artists", label: "music.search.artists" },
];

/** The library column of the Music page: its places on top, then everything the listener keeps. */
export function MusicSide({
  active,
  place,
  openKey,
  connections,
  apple,
  onPlace,
  onOpen,
  onCollection,
  onSpotifyLiked,
  onLibrary,
  onNew,
  onConnect,
}: {
  active: boolean;
  /** The place shown now, or null while a page above it is open. */
  place: MusicTabId | null;
  openKey: string | null;
  connections: MusicConnection[];
  apple: Pick<ReturnType<typeof useAppleLibrary>, "rows" | "status" | "refresh">;
  onPlace: (id: MusicTabId) => void;
  onOpen: (item: MusicCatalogItem) => void;
  onCollection: (entry: Pick<MusicCollectionEntry, "kind" | "id">) => void;
  onSpotifyLiked: () => void;
  onLibrary: () => void;
  onNew: () => void;
  onConnect: (id: string) => void;
}) {
  const t = useT();
  const player = useMusicPlayback();
  const origin = useMusicPlaybackOrigin();
  const [filter, setFilter] = useState<SideFilter>("all");
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const connected = (id: string) =>
    connections.some((row) => row.id === id && row.status === "connected");
  const spotifyOn = connected("spotify");
  const spotify = useSpotifyPlaylists(active && spotifyOn);
  const likedInSpotify = useSpotifyLikedCount(active && spotifyOn);
  const own = useOwnPlaylists(active);
  const songs = t("music.search.tracks");
  const artOf = (tracks: typeof player.likedTracks) =>
    tracks.flatMap((track) => (track.artwork ? [track.artwork] : [])).slice(0, 4);

  const entries = useMemo(() => {
    const pinned: SideEntry[] = [];
    // An empty list beside the one from Spotify would only be a second, useless "Liked songs".
    if (player.likedTracks.length || !spotifyOn)
      pinned.push({
        key: "liked",
        kind: "liked",
        name: t("music.spotifyLibrary.liked"),
        note: t("music.trackCount", { count: player.likedTracks.length }),
        artwork: artOf(player.likedTracks),
      });
    if (spotifyOn)
      pinned.push({
        key: "spotify:liked",
        kind: "liked",
        name: t("music.spotifyLibrary.liked"),
        note: likedInSpotify === null ? songs : t("music.trackCount", { count: likedInSpotify }),
        artwork: [],
        service: "spotify",
        saved: true,
      });
    if (player.recents.length)
      pinned.push({
        key: "recent",
        kind: "recent",
        name: t("radio.recent"),
        note: songs,
        artwork: artOf(player.recents),
      });
    return sideEntries({
      pinned,
      own: own.map((playlist) => playlistEntry(playlist, "")),
      spotify: spotify.playlists,
      rows: apple.rows,
      words: {
        playlist: t("studio.music.kindPlaylist"),
        album: t("studio.music.kindAlbum"),
        artist: t("studio.music.kindArtist"),
      },
    });
  }, [
    t,
    songs,
    spotifyOn,
    likedInSpotify,
    player.likedTracks,
    player.recents,
    own,
    spotify.playlists,
    apple.rows,
  ]);
  const shown = filterSideEntries(entries, filter, query);

  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 60,
    overscan: 8,
    getItemKey: (index) => shown[index].key,
  });

  const playing = origin ? musicOriginName(origin) : "";
  const open = (entry: SideEntry) => {
    if (entry.saved) onSpotifyLiked();
    else if (entry.item) onOpen(entry.item);
    else if (entry.entry) onCollection(entry.entry);
    else onCollection({ kind: entry.kind === "recent" ? "recent" : "liked", id: entry.key });
  };
  const missing = [
    { id: "spotify", name: "Spotify" },
    { id: APPLE_MUSIC, name: "Apple Music" },
  ].filter(
    ({ id }) => connections.some((row) => row.id === id) && !connected(id) && filter === "all",
  );

  return (
    <aside className="music-side" aria-label={t("music.tab.library")}>
      <nav className="music-side-places">
        {PLACES.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-current={place === id ? "page" : undefined}
            onClick={() => onPlace(id)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {LINES[id]}
            </svg>
            <span>{t(label)}</span>
          </button>
        ))}
      </nav>
      <section className="music-side-library">
        <header>
          <button
            type="button"
            className="music-side-title"
            aria-current={place === "library" ? "page" : undefined}
            onClick={onLibrary}
          >
            {t("music.tab.library")}
          </button>
          <button
            type="button"
            className="music-side-icon"
            aria-label={t("studio.music.findInLibrary")}
            aria-pressed={finding}
            onClick={() => {
              setFinding((on) => !on);
              setQuery("");
            }}
          >
            <MusicGlyph name="search" size={19} />
          </button>
          <button
            type="button"
            className="music-side-icon"
            aria-label={t("music.playlist.new")}
            onClick={onNew}
          >
            <MusicGlyph name="plus" size={20} />
          </button>
        </header>
        {finding && (
          <input
            type="search"
            autoFocus
            className="music-side-find"
            value={query}
            maxLength={120}
            placeholder={t("studio.music.findInLibrary")}
            aria-label={t("studio.music.findInLibrary")}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setFinding(false);
              setQuery("");
            }}
          />
        )}
        <div className="music-side-filters">
          {FILTERS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(filter === id ? "all" : id)}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <div ref={scroller} className="music-side-scroll">
          <div className="music-side-rows" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map((row) => {
              const entry = shown[row.index];
              const now = !!playing && entry.name === playing && !!player.current;
              return (
                <button
                  key={row.key}
                  type="button"
                  className="music-side-row"
                  data-now={now || undefined}
                  aria-current={openKey === entry.key ? "page" : undefined}
                  style={{ transform: `translateY(${row.start}px)` }}
                  title={entry.name}
                  onClick={() => open(entry)}
                >
                  <span
                    className="music-side-art"
                    data-round={entry.kind === "artist" || undefined}
                  >
                    {entry.kind === "liked" ? (
                      <MusicPinnedCover kind="liked" artwork={entry.artwork} glyphSize={20} />
                    ) : (
                      <MusicPlaylistCover artwork={entry.artwork} seed={entry.key} glyphSize={18} />
                    )}
                  </span>
                  <span className="music-side-copy">
                    <strong>{entry.name}</strong>
                    <span>
                      {entry.service && <MusicServiceLogo source={entry.service} size={13} />}
                      {entry.note}
                    </span>
                  </span>
                  {now && (
                    <span
                      className="music-bars"
                      data-paused={player.phase !== "playing" || undefined}
                      aria-hidden="true"
                    >
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {!shown.length && !spotify.loading && (
            <p className="music-side-note">{t("music.searchEmpty")}</p>
          )}
          {spotify.failed && (
            <p className="music-side-note">
              {t("studio.music.door.errorTitle", { name: "Spotify" })}
              <button type="button" onClick={spotify.reload}>
                {t("studio.music.door.retry")}
              </button>
            </p>
          )}
          {apple.status === "error" && connected(APPLE_MUSIC) && (
            <p className="music-side-note">
              {t("studio.music.door.errorTitle", { name: "Apple Music" })}
              <button type="button" onClick={apple.refresh}>
                {t("studio.music.door.retry")}
              </button>
            </p>
          )}
          {!query &&
            missing.map(({ id, name }) => (
              <button
                key={id}
                type="button"
                className="music-side-connect"
                onClick={() => onConnect(id)}
              >
                <MusicServiceLogo source={id} size={22} />
                <span>{t("firstRun.home.connect", { name })}</span>
              </button>
            ))}
        </div>
      </section>
    </aside>
  );
}
