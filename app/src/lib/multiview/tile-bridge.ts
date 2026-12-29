import type Hls from "hls.js";
import {
  emptySnapshot,
  type PlayerBridge,
  type PlayerCapabilities,
  type PlayerSnapshot,
  type TrackInfo,
} from "@/lib/player/bridge";
import {
  bufferedAhead,
  keepTracks,
  readAudioTracks,
  videoAudio,
} from "@/lib/player/html5/audio-tracks";

/** What plays in a tile at the moment. `hls` is null for a raw channel or a plain file. */
export type TileMedia = { video: HTMLVideoElement; hls: () => Hls | null };

export type Quality = { id: number; label: string };

/** The part of a channel that can be gone back to, on the video's own clock. */
export type Reach = { start: number; end: number };

/**
 * The player of a Multiview tile for the parts that are made for Pier's player (its controls, and
 * Subling). It loads nothing: the tile goes on playing as before and connects again by itself, and
 * `media` says each time which video that is.
 */
export type TileBridge = PlayerBridge & {
  /** The stream broke. True: it was paused, so the picture stays and play connects again. */
  broke: () => boolean;
  media: (media: TileMedia | null) => void;
  /** Null when the stream keeps nothing to go back to, or isn't live. */
  reach: () => Reach | null;
  isLive: () => boolean;
  qualities: () => Quality[];
  /** -1: the stream chooses. */
  quality: () => number;
  setQuality: (id: number) => void;
};

const CAPABILITIES: PlayerCapabilities = {
  engine: "html5",
  pictureInPicture: false,
  airplay: false,
  chromecast: false,
  hdrPassthrough: false,
  hardwareDecode: true,
};

const EVENTS = [
  "timeupdate",
  "play",
  "playing",
  "pause",
  "waiting",
  "seeking",
  "seeked",
  "ended",
  "error",
  "loadeddata",
  "resize",
  "volumechange",
];

const nothing = () => {};
const never = async () => {};

/** A raw channel can't wait longer than this: the server gives up on it, or the memory is full. */
const RAW_PAUSE_MS = 30_000;

/** `reconnect` opens the channel again, at the live edge. */
export function createTileBridge(
  channel: { url: string; userAgent?: string },
  reconnect: () => void = () => {},
): TileBridge {
  let now: TileMedia | null = null;
  let snap: PlayerSnapshot = { ...emptySnapshot, status: "loading" };
  let started = false;
  let held = false;
  let heldAt = 0;
  let broken = false;
  let waiting = false;
  /** False while Subling shows the lines itself. */
  let visible = true;
  let chosen: TextTrack | null = null;
  const listeners = new Set<(snap: PlayerSnapshot) => void>();

  const texts = (): TextTrack[] =>
    Array.from(now?.video.textTracks ?? []).filter(
      (track) => track.kind === "subtitles" || track.kind === "captions",
    );

  const details = () => now?.hls()?.latestLevelDetails ?? null;

  const isLive = (): boolean => {
    const playlist = details();
    if (playlist) return playlist.live;
    return !Number.isFinite(now?.video.duration ?? NaN);
  };

  const reach = (): Reach | null => {
    if (!now || !isLive()) return null;
    const playlist = details();
    if (playlist) return { start: playlist.fragmentStart, end: playlist.edge };
    const { video } = now;
    // A list the system plays itself says what it keeps. A raw channel only has what was loaded.
    if (/\.m3u8/i.test(channel.url) && video.seekable.length > 0) {
      const at = video.seekable.length - 1;
      return { start: video.seekable.start(at), end: video.seekable.end(at) };
    }
    for (let at = 0; at < video.buffered.length; at++) {
      const [start, end] = [video.buffered.start(at), video.buffered.end(at)];
      if (video.currentTime >= start - 0.5 && video.currentTime <= end + 0.5) return { start, end };
    }
    return null;
  };

  /** The stream's own subtitles are drawn by the page, unless Subling draws them. */
  const readTexts = (): TrackInfo[] => {
    const list = texts();
    const shown = list.find((track) => track.mode === "showing");
    if (shown) chosen = shown;
    else if (visible || (chosen && !list.includes(chosen))) chosen = null;
    if (!visible && chosen?.mode === "showing") chosen.mode = "hidden";
    return list.map((track, at) => ({
      id: String(at),
      label: track.label || track.language || `CC ${at + 1}`,
      lang: track.language || undefined,
      kind: "subtitle",
      selected: track === chosen,
    }));
  };

  const readAudio = (video: HTMLVideoElement): TrackInfo[] => {
    const hls = now?.hls();
    if (!hls?.audioTracks?.length) return readAudioTracks(video);
    return hls.audioTracks.map((track, at) => ({
      id: String(at),
      label: track.name || track.lang || String(at + 1),
      lang: track.lang || undefined,
      kind: "audio",
      selected: hls.audioTrack === at,
    }));
  };

  const line = (): { text: string; start: number } => {
    const cues = chosen?.activeCues ? Array.from(chosen.activeCues) : [];
    const text = cues
      .map((cue) => (cue as VTTCue).text ?? "")
      .join("\n")
      .replace(/<[^>]*>/g, "")
      .trim();
    return { text, start: cues[0]?.startTime ?? 0 };
  };

  const read = (): PlayerSnapshot => {
    if (!now) return { ...emptySnapshot, status: "loading" };
    const { video } = now;
    const subtitleTracks = keepTracks(snap.subtitleTracks, readTexts());
    const { text, start } = line();
    const status = video.error
      ? "error"
      : held
        ? "paused"
        : started || !video.paused
          ? "playing"
          : "loading";
    const end = reach()?.end ?? video.duration;
    return {
      ...snap,
      status,
      positionSec: video.currentTime || 0,
      durationSec: Number.isFinite(end) ? end : 0,
      bufferedSec: bufferedAhead(video),
      buffering: waiting,
      firstFrameReady: started || video.readyState >= 2,
      volume: video.volume,
      muted: video.muted,
      audioTracks: keepTracks(snap.audioTracks, readAudio(video)),
      subtitleTracks,
      subText: text,
      subStartSec: start,
      videoWidth: video.videoWidth || 0,
      videoHeight: video.videoHeight || 0,
    };
  };

  const tell = () => {
    if (!listeners.size) return;
    snap = read();
    for (const listener of [...listeners]) listener(snap);
  };

  const onEvent = (event: Event) => {
    if (!now) return;
    const { video } = now;
    if (event.type === "playing") {
      started = true;
      held = waiting = false;
    } else if (event.type === "play") held = false;
    else if (event.type === "pause") {
      held = !video.ended;
      heldAt = Date.now();
    }
    else if (event.type === "waiting") waiting = true;
    else if (event.type === "timeupdate" && video.readyState >= 3) waiting = false;
    tell();
  };

  const media = (next: TileMedia | null) => {
    if (now) {
      for (const name of EVENTS) now.video.removeEventListener(name, onEvent);
      now.video.textTracks?.removeEventListener?.("change", tell);
    }
    now = next;
    started = held = waiting = broken = false;
    chosen = null;
    if (now) {
      for (const name of EVENTS) now.video.addEventListener(name, onEvent);
      now.video.textTracks?.addEventListener?.("change", tell);
    }
    tell();
  };

  /** Where the newest picture is that plays without a wait. */
  const edge = (end: number) => now?.hls()?.liveSyncPosition ?? end - 1;

  const seek = (sec: number) => {
    const within = reach();
    if (!now || !within || !Number.isFinite(sec)) return;
    // The oldest seconds are thrown away while the jump is still loading them.
    const first = within.start + (details() ? 2 : 0.5);
    now.video.currentTime = Math.max(first, Math.min(sec, edge(within.end)));
    tell();
  };

  const play = async () => {
    if (!now) return;
    const { video } = now;
    const raw = isLive() && !details() && video.buffered.length > 0;
    if (broken || (raw && held && Date.now() - heldAt > RAW_PAUSE_MS)) return reconnect();
    // After a long pause the place where it stood may be gone.
    if (!details() && video.buffered.length > 0 && !reach())
      video.currentTime = video.buffered.start(video.buffered.length - 1) + 0.5;
    await Promise.resolve(video.play()).catch(nothing);
  };

  return {
    media,
    broke: () => (broken = held),
    reach,
    isLive,
    qualities: () => {
      const levels = now?.hls()?.levels ?? [];
      const seen = new Set<string>();
      return levels
        .map((level, id) => ({
          id,
          label: level.height
            ? `${level.height}p`
            : level.bitrate
              ? `${(level.bitrate / 1e6).toFixed(1)} Mbps`
              : "",
        }))
        .reverse()
        .filter(({ label }) => label && !seen.has(label) && !!seen.add(label));
    },
    quality: () => {
      const hls = now?.hls();
      return !hls || hls.autoLevelEnabled ? -1 : hls.nextLevel;
    },
    setQuality: (id) => {
      const hls = now?.hls();
      if (hls) hls.nextLevel = id;
      tell();
    },
    attach: nothing,
    detach: nothing,
    load: never,
    play,
    pause: () => now?.video.pause(),
    seek,
    setVolume: (volume) => {
      if (now) now.video.volume = Math.max(0, Math.min(1, volume));
    },
    setMuted: (muted) => {
      if (now) now.video.muted = muted;
    },
    // A live channel has one speed.
    setRate: nothing,
    setAudioTrack: (id) => {
      const hls = now?.hls();
      if (hls?.audioTracks?.length) hls.audioTrack = Number(id);
      else {
        const tracks = now ? videoAudio(now.video) : null;
        const at = readAudioTracks(now?.video ?? ({} as HTMLVideoElement)).findIndex(
          (track) => track.id === id,
        );
        if (tracks && at >= 0)
          for (let one = 0; one < tracks.length; one++) tracks[one].enabled = one === at;
      }
      tell();
    },
    setSubtitleTrack: (id) => {
      const list = texts();
      chosen = id === null ? null : (list[Number(id)] ?? null);
      for (const track of list)
        track.mode = track !== chosen ? "disabled" : visible ? "showing" : "hidden";
      tell();
    },
    setSecondarySubtitleTrack: nothing,
    setSubVisible: (on) => {
      readTexts();
      visible = on;
      if (chosen) chosen.mode = on ? "showing" : "hidden";
      tell();
    },
    setSubDelay: nothing,
    setAudioDelay: nothing,
    setPanscan: nothing,
    setVideoZoom: nothing,
    setAspectOverride: nothing,
    setStretch: nothing,
    setVideoEq: nothing,
    setAnime4kShaders: nothing,
    addSubtitle: async () => false,
    getSelectedTrackCues: () => null,
    getSelectedTrackUrl: () => null,
    getLoadedMediaSource: () => ({
      url: channel.url,
      headers: channel.userAgent ? { "User-Agent": channel.userAgent } : undefined,
    }),
    setAudioNormalize: nothing,
    screenshot: async () => ({ ok: false }),
    setAbLoop: nothing,
    requestPiP: never,
    exitPiP: never,
    requestFullscreen: never,
    exitFullscreen: never,
    capabilities: () => CAPABILITIES,
    mediaElement: () => now?.video ?? null,
    subscribe: (listener) => {
      listeners.add(listener);
      snap = read();
      listener(snap);
      return () => void listeners.delete(listener);
    },
    destroy: () => media(null),
  };
}
