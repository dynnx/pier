import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { LoaderCircle, Pause, Play } from "@/components/icons/music-icons";
import { MusicPlaylistCover } from "@/components/music/music-playlist-cover";
import { MusicServiceLogo } from "@/components/music/music-service-logo";
import { useMusicSourcePicker } from "@/components/music/music-source-picker";
import type { AppleLibraryStatus } from "@/components/music/use-apple-library";
import { useT } from "@/lib/i18n";
import { toggleMusicPlayback } from "@/lib/music/player";
import { useMusicPlaybackOrigin } from "@/lib/music/playback-origin";
import { loadServiceCollection } from "@/lib/music/service-collection";
import { resumeTrack, serviceDoor, type ServiceDoor } from "@/lib/music/service-doors";
import {
  getServiceLast,
  hydrateServiceLast,
  MUSIC_SERVICES,
  serviceLastOf,
  subscribeServiceLast,
  type MusicService,
  type ServiceCollection,
} from "@/lib/music/service-last";
import { sourceLabel } from "@/lib/music/source-label";
import type { MusicCatalogRow, MusicConnection } from "@/lib/music/types";
import { useMusicPlayback } from "@/lib/music/use-music-playback";
import { useProxiedImageSrc } from "@/lib/remote-image-proxy";
import type { MusicFeedStatus } from "./use-music-data";
import "./music-service-doors.css";

type Rows = { rows: readonly MusicCatalogRow[]; status: AppleLibraryStatus | MusicFeedStatus };
const DOOR = "studio.music.door.";
const nameOf = (item: ServiceCollection) => (item.kind === "album" ? item.title : item.name);
const picturesOf = (item: ServiceCollection) =>
  item.kind === "album" ? [item.artwork] : item.artwork;

/** Spotify and Apple Music, first on For you: go on where you were, or see everything there. */
export function MusicServiceDoors({
  connections,
  connecting,
  home,
  apple,
  onOpen,
  onAll,
  onConnect,
  onRetry,
}: {
  connections: readonly MusicConnection[];
  connecting: boolean;
  /** The rows of the start page, which hold what Spotify gave. */
  home: Rows;
  /** The Music app's library. */
  apple: Rows;
  onOpen: (item: ServiceCollection) => void;
  onAll: (service: MusicService) => void;
  onConnect: (service: MusicService) => void;
  onRetry: (service: MusicService) => void;
}) {
  const t = useT();
  const last = useSyncExternalStore(subscribeServiceLast, getServiceLast, getServiceLast);
  useEffect(() => void hydrateServiceLast().catch(() => {}), []);
  const doors = MUSIC_SERVICES.flatMap((service): Array<{ door: ServiceDoor; account?: string }> => {
    const from = service === "spotify" ? home : apple;
    // The boxes stand from the first moment, so the rows below do not jump.
    if (connections.length === 0 && connecting) return [{ door: { service, state: "loading" } }];
    const connection = connections.find((entry) => entry.id === service);
    const door = serviceDoor(
      service,
      connection,
      from.rows,
      from.status,
      last.find((entry) => entry.service === service),
      t("music.spotifyLibrary.liked"),
    );
    return door ? [{ door, account: connection?.account }] : [];
  });
  if (doors.length === 0) return null;
  return (
    <div className="music-doors">
      {doors.map(({ door, account }) =>
        door.state === "ready" ? (
          <OpenDoor
            key={door.service}
            door={door}
            account={account}
            onOpen={onOpen}
            onAll={onAll}
          />
        ) : (
          <ClosedDoor
            key={door.service}
            door={door}
            onConnect={onConnect}
            onAll={onAll}
            onRetry={onRetry}
          />
        ),
      )}
    </div>
  );
}

function Head({ service }: { service: MusicService }) {
  return (
    <div className="music-door-service">
      <MusicServiceLogo source={service} size={22} />
      {sourceLabel(service)}
    </div>
  );
}

function ClosedDoor({
  door,
  onConnect,
  onAll,
  onRetry,
}: {
  door: Extract<ServiceDoor, { state: "off" | "signin" | "loading" | "empty" | "error" }>;
  onConnect: (service: MusicService) => void;
  onAll: (service: MusicService) => void;
  onRetry: (service: MusicService) => void;
}) {
  const t = useT();
  const name = sourceLabel(door.service);
  if (door.state === "loading")
    return (
      <section className="music-door" data-state="loading" aria-label={name} aria-busy="true">
        <Head service={door.service} />
        <span className="music-door-bar" />
        <span className="music-door-bar" />
      </section>
    );
  const said: Record<typeof door.state, [string, string, string, () => void]> = {
    off: ["offTitle", "off", "connect", () => onConnect(door.service)],
    signin: ["signinTitle", "signin", "signinButton", () => onConnect(door.service)],
    empty: ["emptyTitle", "off", "all", () => onAll(door.service)],
    error: ["errorTitle", "error", "retry", () => onRetry(door.service)],
  };
  const [title, text, button, act] = said[door.state];
  return (
    <section className="music-door" data-state={door.state} aria-label={name}>
      <Head service={door.service} />
      <h3>{t(DOOR + title, { name })}</h3>
      <p>{t(DOOR + text, { name })}</p>
      <div className="music-door-actions">
        <button type="button" className="music-door-play" data-plain onClick={act}>
          {t(DOOR + button, { name })}
        </button>
      </div>
    </section>
  );
}

function OpenDoor({
  door,
  account,
  onOpen,
  onAll,
}: {
  door: Extract<ServiceDoor, { state: "ready" }>;
  account?: string;
  onOpen: (item: ServiceCollection) => void;
  onAll: (service: MusicService) => void;
}) {
  const t = useT();
  const { openSourcePicker } = useMusicSourcePicker();
  const player = useMusicPlayback();
  const origin = useMusicPlaybackOrigin();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );
  const { item, service } = door;
  const name = nameOf(item);
  const here = serviceLastOf(player, origin, false)?.item.id === item.id;
  const playing = here && player.phase === "playing";

  const play = async () => {
    if (here) {
      toggleMusicPlayback();
      return;
    }
    const mine = ++run.current;
    setBusy(true);
    setFailed(false);
    try {
      const last = getServiceLast().find((entry) => entry.service === service);
      const { tracks, register } = await loadServiceCollection(
        item,
        last?.item.id === item.id ? last.trackKey : undefined,
        () => run.current === mine,
      );
      if (run.current !== mine) return;
      const track = resumeTrack(tracks, last, item);
      if (!track) throw new Error("Nothing to play");
      register(tracks);
      openSourcePicker(track, tracks);
    } catch {
      if (run.current === mine) setFailed(true);
    } finally {
      if (run.current === mine) setBusy(false);
    }
  };

  const mine = item.kind === "playlist" && (!item.subtitle || item.subtitle === account);
  const line =
    item.kind === "album"
      ? t(DOOR + (door.why === "album" ? "newAlbum" : "album"), { artist: item.artist })
      : item.id === "spotify:liked"
        ? t(`${DOOR}liked`)
        : door.songs !== null && door.songs > 1
          ? t(DOOR + (mine ? "mineSongs" : "listSongs"), { count: door.songs })
          : t(DOOR + (mine ? "mine" : "list"));
  const stopped = door.stoppedAt && !here ? t(`${DOOR}stopped`, { place: door.stoppedAt }) : "";
  return (
    <section className="music-door" data-state="ready" aria-label={sourceLabel(service)}>
      <Glow src={picturesOf(item).find(Boolean)} />
      <Head service={service} />
      <h3>
        <button type="button" onClick={() => onOpen(item)} title={name}>
          {name}
        </button>
      </h3>
      <p role={failed ? "alert" : undefined}>
        {failed ? t("music.error.load") : `${line} ${stopped}`.trim()}
      </p>
      <div className="music-door-actions">
        <button
          type="button"
          className="music-door-play"
          aria-label={`${t(playing ? "music.pause" : "music.play")}: ${name}`}
          aria-busy={busy || undefined}
          disabled={busy}
          onClick={() => void play()}
        >
          {busy ? (
            <LoaderCircle
              size={16}
              className="animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : playing ? (
            <Pause size={16} fill="currentColor" aria-hidden="true" />
          ) : (
            <Play size={16} fill="currentColor" aria-hidden="true" />
          )}
          {t(playing ? "music.pause" : "music.play")}
        </button>
        <button type="button" className="music-door-all" onClick={() => onAll(service)}>
          {t(`${DOOR}all`, { name: sourceLabel(service) })}
        </button>
      </div>
      {door.behind && (
        <Picture item={door.behind} className="music-door-behind" onOpen={onOpen} />
      )}
      <Picture item={item} className="music-door-cover" onOpen={onOpen} />
    </section>
  );
}

/** The covers repeat what the words beside them do, so the keyboard passes them by. */
function Picture({
  item,
  className,
  onOpen,
}: {
  item: ServiceCollection;
  className: string;
  onOpen: (item: ServiceCollection) => void;
}): ReactNode {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      className={className}
      onClick={() => onOpen(item)}
    >
      <MusicPlaylistCover artwork={picturesOf(item)} seed={item.id} className="rounded-[10px]" />
    </button>
  );
}

/** The cover itself, blurred, colours the box. */
function Glow({ src }: { src?: string }) {
  const resolved = useProxiedImageSrc(src);
  const [failed, setFailed] = useState<string>();
  if (!resolved || failed === resolved) return null;
  return (
    <img
      src={resolved}
      alt=""
      aria-hidden="true"
      draggable={false}
      className="music-door-glow"
      onError={() => setFailed(resolved)}
    />
  );
}
