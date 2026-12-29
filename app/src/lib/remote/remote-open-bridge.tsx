import { useEffect, useRef } from "react";
import {
  goBigPictureTab,
  isBigPictureActive,
  pushBigPicture,
  type BigPictureTabKind,
} from "@/lib/big-picture";
import type { Meta } from "@/lib/cinemeta";
import { useProfiles } from "@/lib/profiles";
import { useView, type PlayEpisode } from "@/lib/view";
import { useSettings } from "@/lib/settings";
import { localOff } from "@/lib/streams/source-kinds";
import { resolveLocalPlayVersions } from "@/lib/local-library/playback";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import { metaIsAnime } from "@/lib/player/anime-src";
import { openLocalVersions } from "@/lib/player/local-versions-modal";
import { mediaServerConnections } from "@/lib/media-server/connections";
import { serverPlayableCopies } from "@/lib/media-server/selectors";
import { findOnServers } from "@/lib/media-server/to-play";
import { createMediaServerPlayerSrc, decidePlaybackSource } from "@/lib/media-server/playback";
import { showStart } from "./play-start";
import { requestBpPlay } from "@/views/big-picture/bp-play-request";

type RemoteOpen =
  | { action: "openMeta"; metaId: string; metaType: string; name?: string; poster?: string }
  | { action: "openService"; service: string }
  | { action: "goView"; view: string }
  | {
      action: "playMeta";
      metaId: string;
      metaType: string;
      name?: string;
      poster?: string;
      season?: number;
      episode?: number;
      resume?: boolean;
    };

const BIG_PICTURE_TABS: readonly string[] = [
  "home",
  "discover",
  "anime",
  "shows",
  "movies",
  "live",
  "sports",
  "library",
  "collections",
  "manga",
  "settings",
] satisfies BigPictureTabKind[];

type MetaOpen = Extract<RemoteOpen, { metaId: string }>;

function toMeta(d: MetaOpen): Meta {
  return {
    id: d.metaId,
    type: (d.metaType === "series"
      ? "series"
      : d.metaType === "anime"
        ? "anime"
        : "movie") as Meta["type"],
    name: d.name ?? "",
    poster: d.poster,
  };
}

/**
 * Host-side bridge: when a connected phone remote sends openMeta/playMeta, the
 * session dispatches a `harbor:remote-open` event; this drives the host's own
 * ViewProvider so the desktop opens the detail page or starts playback.
 */
export function RemoteOpenBridge() {
  const { openMeta, openPerson, openPicker, openPlayer, openService, setView } = useView();
  const { settings } = useSettings();
  const { activeId, pickerOpen, selectProfile } = useProfiles();
  const nobody = pickerOpen || activeId == null;
  useEffect(() => {
    const onSetProfile = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (id) selectProfile(id);
    };
    window.addEventListener("harbor:remote-set-profile", onSetProfile);
    return () => window.removeEventListener("harbor:remote-set-profile", onSetProfile);
  }, [selectProfile]);
  const turn = useRef(0);
  // What one person asked for doesn't start for the next one while the show is still looked up.
  useEffect(() => void turn.current++, [activeId, nobody]);
  useEffect(() => {
    const onOpen = async (e: Event) => {
      const d = (e as CustomEvent<RemoteOpen>).detail;
      if (!d || nobody) return;
      const mine = ++turn.current;
      if (d.action === "goView") {
        if (isBigPictureActive() && BIG_PICTURE_TABS.includes(d.view)) {
          goBigPictureTab(d.view as BigPictureTabKind);
          return;
        }
        setView(d.view as Parameters<typeof setView>[0]);
        return;
      }
      if (d.action === "openService") {
        if (isBigPictureActive()) {
          pushBigPicture({
            kind: "service",
            service: d.service as NonNullable<Parameters<typeof openService>[0]>,
          });
          return;
        }
        openService(d.service as Parameters<typeof openService>[0]);
        return;
      }
      if (d.action === "openMeta" && d.metaId.startsWith("person:")) {
        const pid = Number(d.metaId.slice(7));
        if (!Number.isFinite(pid)) return;
        if (isBigPictureActive())
          pushBigPicture({ kind: "person", personId: pid, name: d.name ?? "" });
        else openPerson(pid);
        return;
      }
      const meta = toMeta(d);
      if (isBigPictureActive()) {
        const metaId = `${meta.type}:${meta.id}`;
        if (d.action === "playMeta")
          requestBpPlay(
            metaId,
            d.season != null && d.episode != null
              ? { season: d.season, episode: d.episode }
              : undefined,
          );
        pushBigPicture({ kind: "detail", metaId });
        return;
      }
      if (d.action === "openMeta") {
        openMeta(meta);
        return;
      }
      const { episode, sure }: { episode?: PlayEpisode; sure: boolean } =
        d.season != null && d.episode != null
          ? { episode: { season: d.season, episode: d.episode }, sure: true }
          : await showStart(meta, settings.tmdbKey).catch(() => ({ sure: false }));
      if (mine !== turn.current) return;
      const stream = () =>
        openPicker(meta, episode, {
          autoPlay: sure && settings.instantPlay,
          resume: d.resume ?? true,
        });
      void (async () => {
        const tmdb = meta.id.match(/^tmdb:(?:movie|tv|series):(\d+)$/);
        const identity = {
          tmdbId: tmdb ? Number(tmdb[1]) : undefined,
          imdbId: meta.id.startsWith("tt") ? meta.id : undefined,
        };
        const local = localOff(settings) ? [] : resolveLocalPlayVersions(meta, episode ?? null);
        const connections = mediaServerConnections();
        const serverItems = await findOnServers(identity, meta, episode);
        const serverCopies = serverPlayableCopies(serverItems, connections);
        const decision = decidePlaybackSource(settings, local.length, serverCopies);
        if (decision.kind === "online") {
          stream();
          return;
        }
        if (decision.kind === "local" && local[0]) {
          openPlayer(localPlayerSrc(local[0], metaIsAnime(meta), episode));
          return;
        }
        const playServer = async (copy: (typeof serverCopies)[number]) => {
          const item = serverItems.find(
            (candidate) =>
              candidate.connectionId === copy.connectionId && candidate.id === copy.itemId,
          );
          const connection =
            item && connections.find((candidate) => candidate.id === item.connectionId);
          if (!item || !connection) return;
          openPlayer(
            await createMediaServerPlayerSrc({
              meta,
              episode,
              connection,
              item,
              versionId: copy.version.id,
            }),
          );
        };
        if (decision.kind === "home-server") {
          await playServer(decision.copy);
          return;
        }
        openLocalVersions({
          title: meta.name,
          poster: meta.poster,
          entries: local,
          onPlayLocal: (entry) => openPlayer(localPlayerSrc(entry, metaIsAnime(meta), episode)),
          serverCopies,
          onPlayServer: playServer,
          onStream: stream,
        });
      })().catch(stream);
    };
    window.addEventListener("harbor:remote-open", onOpen);
    return () => window.removeEventListener("harbor:remote-open", onOpen);
  }, [openMeta, openPerson, openPicker, openPlayer, openService, setView, settings, nobody]);
  return null;
}
