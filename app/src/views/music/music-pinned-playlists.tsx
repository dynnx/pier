import { useRef, useState, type MouseEvent } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { confirmAction } from "@/lib/confirm-action";
import { emitListToast } from "@/components/lists/list-toast";
import { MusicCoverCard } from "@/components/music/music-cover-card";
import {
  MusicPlaylistEditDialog,
  type PlaylistEditTarget,
} from "@/components/music/music-playlist-edit-dialog";
import {
  harborPlaylistMenuItems,
  spotifyPlaylistMenuItems,
} from "@/components/music/music-playlist-menu-items";
import { MusicTrackMenu, type MusicTrackMenuItem } from "@/components/music/music-track-menu";
import { Row } from "@/components/row";
import { deleteMusicPlaylist, exportMusicM3u, listMusicPlaylists } from "@/lib/music/library";
import { recordMusicPlaylistPlayback } from "@/lib/music/playback-origin";
import {
  renamePinnedMusicPlaylist,
  unpinMusicPlaylist,
  useMusicPlaylistPinned,
  usePinnedMusicPlaylists,
  type MusicPinnedPlaylist,
} from "@/lib/music/pinned-playlists";
import {
  importSpotifyCollection,
  loadSpotifyPlaylist,
  spotifyLibraryErrorKey,
  type SpotifyLibraryPlaylist,
} from "@/lib/music/spotify-library";
import { openUrl } from "@/lib/window";
import type { MusicCatalogItem } from "@/lib/music/types";
import type { MusicBand, MusicBandContext } from "./music-band-types";

const SHELF_MIN = 160;
const TOLD_MS = 4_000;

function asPlaylistItem(entry: MusicPinnedPlaylist): MusicCatalogItem {
  return {
    kind: "playlist",
    id: entry.id,
    connectorId: entry.spotify ? "spotify" : "catalog",
    name: entry.name,
    artwork: entry.artwork,
  };
}

function playlistFilename(name: string): string {
  const safe = name
    .replace(/[<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `${safe || "playlist"}.m3u`;
}

function PinnedToHome({ ctx, title }: { ctx: MusicBandContext; title: string }) {
  const t = ctx.t;
  const pinned = usePinnedMusicPlaylists();
  const anchor = useRef<HTMLElement | null>(null);
  const [target, setTarget] = useState<{
    entry: MusicPinnedPlaylist;
    x: number;
    y: number;
  } | null>(null);
  const [spotifyInfo, setSpotifyInfo] = useState<SpotifyLibraryPlaylist | null>(null);
  const [editTarget, setEditTarget] = useState<PlaylistEditTarget | null>(null);
  const pinnedHere = useMusicPlaylistPinned(target?.entry.id ?? "");

  const openEntry = (entry: MusicPinnedPlaylist) => {
    if (entry.spotify) {
      ctx.openLibrary({ view: "spotify", spotifyKind: "playlists", playlistId: entry.id });
      return;
    }
    ctx.openLibrary({ view: "playlists", playlistId: entry.id });
  };

  const harborPlaylist = async (id: string) =>
    (await listMusicPlaylists()).find((playlist) => playlist.id === id) ?? null;

  /** The menu is closed by now, so whatever goes wrong is told at the bottom of the window. */
  const say = (action: Promise<void>, spotify = false) =>
    void action.catch((error: unknown) =>
      emitListToast(
        spotify
          ? t(spotifyLibraryErrorKey(error))
          : error instanceof Error
            ? error.message
            : String(error),
        "error",
        undefined,
        TOLD_MS,
      ),
    );

  const playEntry = async (entry: MusicPinnedPlaylist) => {
    const playlist = await harborPlaylist(entry.id);
    const first = playlist?.tracks[0];
    if (!playlist || !first) throw new Error(t("music.row.emptyRow"));
    recordMusicPlaylistPlayback(playlist, playlist.tracks);
    ctx.playTrack(first, playlist.tracks);
  };

  const exportEntry = async (entry: MusicPinnedPlaylist) => {
    const playlist = await harborPlaylist(entry.id);
    if (!playlist?.tracks.length) throw new Error(t("music.row.emptyRow"));
    const path = await save({
      defaultPath: playlistFilename(playlist.name),
      filters: [{ name: t("music.m3u.playlist"), extensions: ["m3u"] }],
    });
    if (typeof path !== "string") return;
    await exportMusicM3u(playlist.id, path);
    emitListToast(
      t("music.m3u.exportedNotice", { count: playlist.tracks.length, name: playlist.name }),
      "success",
      undefined,
      TOLD_MS,
    );
  };

  const deleteEntry = async (entry: MusicPinnedPlaylist) => {
    if (
      !(await confirmAction({
        title: t("music.playlist.deleteTitle"),
        message: t("music.playlist.deleteConfirm"),
        confirmLabel: t("common.delete"),
        destructive: true,
      }))
    )
      return;
    await deleteMusicPlaylist(entry.id);
    unpinMusicPlaylist(entry.id);
  };

  const importEntry = async (entry: MusicPinnedPlaylist) => {
    const { playlist, skipped } = await importSpotifyCollection({
      kind: "playlist",
      playlistId: entry.id,
      name: entry.name,
    });
    const done = t("music.spotifyLibrary.imported", {
      count: playlist.tracks.length,
      name: playlist.name,
    });
    emitListToast(
      skipped ? `${done} ${t("music.spotifyLibrary.skipped", { count: skipped })}` : done,
      "success",
      undefined,
      TOLD_MS,
    );
  };

  const editEntry = async (entry: MusicPinnedPlaylist) => {
    if (entry.spotify) {
      const found = spotifyInfo ?? (await loadSpotifyPlaylist(entry.id));
      if (!found) throw new Error("not found");
      setEditTarget({ id: found.id, name: found.name, artwork: found.artwork, spotify: true });
      return;
    }
    const playlist = await harborPlaylist(entry.id);
    setEditTarget({
      id: entry.id,
      name: playlist?.name ?? entry.name,
      source: playlist?.source,
      artwork: playlist?.tracks.map((track) => track.artwork) ?? entry.artwork,
    });
  };

  const openMenu = (entry: MusicPinnedPlaylist) => (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    anchor.current = event.currentTarget;
    setSpotifyInfo(null);
    setTarget({ entry, x: event.clientX, y: event.clientY });
    if (entry.spotify) {
      // Editable is only known from the account's playlist list, so fetch the
      // record the same way the library does and let the menu fill in.
      void loadSpotifyPlaylist(entry.id)
        .then(setSpotifyInfo)
        .catch(() => setSpotifyInfo(null));
    }
  };

  const items: MusicTrackMenuItem[] = target
    ? target.entry.spotify
      ? spotifyPlaylistMenuItems({
          t,
          name: target.entry.name,
          pinned: pinnedHere,
          editable: Boolean(spotifyInfo?.editable),
          onOpen: () => openEntry(target.entry),
          onEdit: () => say(editEntry(target.entry), true),
          onTogglePin: () => unpinMusicPlaylist(target.entry.id),
          onImport: () => say(importEntry(target.entry), true),
          onOpenInSpotify: () =>
            openUrl(`https://open.spotify.com/playlist/${target.entry.id.split(":").pop()}`),
        })
      : harborPlaylistMenuItems({
          t,
          name: target.entry.name,
          pinned: pinnedHere,
          onPlay: () => say(playEntry(target.entry)),
          onOpen: () => openEntry(target.entry),
          onEdit: () => say(editEntry(target.entry)),
          onRename: () => say(editEntry(target.entry)),
          onTogglePin: () => unpinMusicPlaylist(target.entry.id),
          onExport: () => say(exportEntry(target.entry)),
          onDelete: () => say(deleteEntry(target.entry)),
        })
    : [];

  if (!pinned.length) return null;

  const head = (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="truncate text-[17px] font-medium tracking-tight text-ink">{title}</span>
    </span>
  );

  return (
    <>
      <Row title={head} shape="square" min={SHELF_MIN} scrollKey="music:pinned-to-home">
        {pinned.map((entry) => (
          <MusicCoverCard
            key={entry.id}
            item={asPlaylistItem(entry)}
            subtitle={entry.spotify ? "Spotify" : t("music.playlists")}
            onOpen={() => openEntry(entry)}
            onMenu={openMenu(entry)}
          />
        ))}
      </Row>
      <MusicTrackMenu
        anchorRef={anchor}
        open={target !== null}
        onClose={() => {
          setTarget(null);
          setSpotifyInfo(null);
        }}
        items={items}
        position={target ? { x: target.x, y: target.y } : null}
      />
      {editTarget && (
        <MusicPlaylistEditDialog
          key={editTarget.id}
          target={editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={(name) => renamePinnedMusicPlaylist(editTarget.id, name)}
        />
      )}
    </>
  );
}

export function pinnedPlaylistsBand(ctx: MusicBandContext): MusicBand {
  return {
    key: "music:pinned-to-home",
    title: ctx.t("music.pinned.title"),
    catalog: false,
    render: (title) => <PinnedToHome ctx={ctx} title={title} />,
  };
}
