import { isRadioTrack } from "@/lib/live-radio/stations";
import { artworkBytes, musicArtworkPixels } from "./appearance";
import { musicVolumeCeiling } from "./audio-settings";
import { isMusicLiked } from "./liked";
import type { LyricLine } from "./lyrics";
import {
  appendMusicPlaylistPage,
  editMusicQueue,
  enqueueMusic,
  getMusicState,
  nextMusic,
  playMusic,
  previousMusic,
  seekMusic,
  setMusicVolume,
  subscribeMusic,
  toggleMusicLiked,
  toggleMusicPlayback,
} from "./player";
import { queueTrackKey } from "./queue-order";
import { SublingShelf } from "./subling-shelf";
import {
  cycleMusicRepeat,
  getMusicTransport,
  musicUpcoming,
  subscribeTransport,
  toggleMusicShuffle,
} from "./transport";
import type { MusicPlayerState, MusicTrack } from "./types";

/**
 * Subling's lyrics page (public/subling-music) with Pier's player behind it. The page draws
 * everything; this tells it what plays, where, with which cover and lyrics, and does what its
 * buttons ask. In Subling the same is done by host/follow.js and host/music.js.
 */

type Page = Window & {
  __slMpv?: { recv(message: object): unknown };
  __slPlayer?: { recv(message: object): unknown };
};
export type PageLyrics = {
  /** The song they are of (queueTrackKey). */
  of: string;
  state: "looking" | "ready" | "none" | "offline";
  lines: readonly LyricLine[];
  offset: number;
  source?: string;
};
export type PageWindow = {
  close(): void;
  home(): void;
  fullscreen(on: boolean): void;
  isFullscreen(): boolean;
};
type Message = { op?: string } & Record<string, unknown>;

/** The strip at the top that Subling leaves free for the window's own buttons. */
export const PAGE_TOP = 40;
const NEXT_SHOWN = 200;
const SEEK_SETTLES_MS = 2000;

const stamp = (seconds: number) => {
  const at = Math.max(0, seconds);
  const minutes = Math.floor(at / 60);
  return `${String(minutes).padStart(2, "0")}:${(at - minutes * 60).toFixed(2).padStart(5, "0")}`;
};

/** Pier's lines as the LRC the page reads, with the time of each word where it is known. */
export function lyricsAsLrc(lines: readonly LyricLine[], offset = 0): string {
  return lines
    .filter((line) => !line.unsynced)
    .map((line) => {
      let from = 0;
      let text = "";
      for (const word of line.words ?? []) {
        const said = word.text.trim();
        const at = said ? line.text.indexOf(said, from) : -1;
        if (at < 0) continue;
        text += `${line.text.slice(from, at)}<${stamp(word.at + offset)}>${said}`;
        if (word.end !== undefined) text += `<${stamp(word.end + offset)}>`;
        from = at + said.length;
      }
      return `[${stamp(line.at + offset)}]${text}${line.text.slice(from)}`;
    })
    .join("\n");
}

/** Two dark colours of the cover for white text, and how far a light cover is dimmed. */
export function coverTint(pixels: ArrayLike<number>) {
  const sum = [0, 0, 0];
  let weight = 0;
  let light = 0;
  let count = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const color = [pixels[i], pixels[i + 1], pixels[i + 2]];
    // Colourful spots count for more.
    const w = 1 + (Math.max(...color) - Math.min(...color)) / 16;
    weight += w;
    count += 1;
    light += (0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]) / 255;
    color.forEach((value, channel) => (sum[channel] += value * w));
  }
  if (!count) return null;
  const mean = sum.map((value) => value / weight);
  const luma = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2];
  const hex = (to: number) =>
    `#${mean
      .map((value) =>
        Math.round(Math.min(120, value * Math.min(1, to / Math.max(1, luma))))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  const bright = Math.min(1, Math.max(0, light / count - 0.6) / 0.4);
  return { top: hex(58), bottom: hex(30), dim: (0.42 - 0.1 * bright).toFixed(3) };
}

async function coverOf(src: string) {
  const [blob, pixels] = await Promise.all([artworkBytes(src), musicArtworkPixels(src)]);
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { image: btoa(binary), tint: pixels && coverTint(pixels) };
}

const playing = (state: MusicPlayerState) =>
  state.phase === "playing" || state.phase === "resolving";
const REPEATS = { off: 0, all: 1, one: 2 } as const;

export class SublingMusicPage {
  private fill = 0;
  private page: Page | null = null;
  private lyricsReady = false;
  private playerReady = false;
  private key: string | null = null;
  private id = "";
  private cover: string | null = null;
  private lyrics: PageLyrics = { of: "", state: "looking", lines: [], offset: 0 };
  private sentLyrics = "";
  private sentNow = "";
  private sought: { time: number; at: number } | null = null;
  private loud = 0.82;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private stops: (() => void)[] = [];
  readonly shelf = new SublingShelf();

  constructor(private readonly view: PageWindow) {}

  /** The bridge the page finds on its parent, until `close`. */
  open(frame: () => Window | null): void {
    const bridge = {
      page: (message: Message) => {
        this.page = frame() as Page | null;
        return this.fromLyrics(message);
      },
      ask: (op: string, data: Message) => {
        this.page = frame() as Page | null;
        return this.fromPlayer(op, data);
      },
    };
    Object.defineProperty(window, "__sublingMusic", { value: bridge, configurable: true });
    this.stops = [
      subscribeMusic(() => this.tell()),
      subscribeTransport(() => this.tell()),
      () => {
        if ((window as { __sublingMusic?: unknown }).__sublingMusic === bridge)
          Reflect.deleteProperty(window, "__sublingMusic");
      },
    ];
  }

  close(): void {
    this.stops.forEach((stop) => stop());
    this.stops = [];
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.page = null;
    this.lyricsReady = this.playerReady = false;
    this.key = null;
  }

  get ready(): boolean {
    return this.lyricsReady;
  }

  setLyrics(lyrics: PageLyrics): void {
    this.lyrics = lyrics;
    this.sendLyrics();
  }

  /** The window went to full screen or came back. */
  fullscreenChanged(): void {
    const on = this.view.isFullscreen();
    const top = on ? 0 : PAGE_TOP;
    this.page?.__slPlayer?.recv({ t: "place", place: "window", over: true, top });
    this.post({ t: "full", on, top });
  }

  /** Escape and F, pressed while Pier has the keyboard. */
  press(event: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey">): boolean {
    if (!this.lyricsReady || event.shiftKey || event.altKey) return false;
    if (!/^(?:Escape|F11|f)$/i.test(event.key)) return false;
    return !!this.post({ t: "hostkey", key: event.key });
  }

  private post(message: object): unknown {
    return this.page?.__slMpv?.recv(message);
  }

  private later(run: () => void, ms: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, ms);
    this.timers.add(timer);
  }

  private position(state: MusicPlayerState): number {
    const jump = this.sought;
    if (!jump) return state.currentTime;
    // Just after a jump the player still tells the old place.
    const age = Date.now() - jump.at;
    const there = jump.time + (state.phase === "playing" ? age / 1000 : 0);
    if (age > SEEK_SETTLES_MS || Math.abs(state.currentTime - there) < 1.5) {
      this.sought = null;
      return state.currentTime;
    }
    return there;
  }

  private tell(): void {
    this.tellLyrics();
    this.tellPlayer();
  }

  private tellLyrics(restart = false): void {
    if (!this.lyricsReady) return;
    const state = getMusicState();
    const track = state.current;
    const duration = state.duration || track?.durationSeconds || undefined;
    const key = track ? queueTrackKey(track) : null;
    if (!track || !key) {
      if (this.key) this.post({ t: "idle" });
      this.key = null;
      return;
    }
    if (key === this.key) {
      this.post({
        t: "state",
        time: this.position(state),
        paused: !playing(state),
        speed: 1,
        duration,
        restart,
      });
      return;
    }
    this.key = key;
    this.id = `song-${key}`;
    this.sought = null;
    this.cover = null;
    this.sentLyrics = "";
    this.post({
      t: "media",
      id: this.id,
      title: track.artist ? `${track.title} — ${track.artist}` : track.title,
      paused: !playing(state),
      time: state.currentTime,
      duration,
      w: 1280,
      h: 720,
    });
    const art = { t: "art", music: true, title: track.title, artist: track.artist, source: "Pier" };
    this.post(art);
    void coverOf(track.artwork)
      .catch(() => null)
      .then((cover) => {
        if (this.key !== key) return;
        this.cover = cover?.image ?? null;
        this.post({ ...art, image: this.cover ?? "" });
        this.post({ t: "tint", top: "#1c1c1f", bottom: "#121214", ...cover?.tint });
      });
    this.sendLyrics();
  }

  private sendLyrics(): void {
    const track = getMusicState().current;
    if (!this.lyricsReady || !this.key || !track || queueTrackKey(track) !== this.key) return;
    const { of, lines, offset, source } = this.lyrics;
    const state = of === this.key ? this.lyrics.state : "looking";
    const lrc = state === "ready" ? lyricsAsLrc(lines, offset) : "";
    const plain = state === "ready" && !lrc ? lines.map((line) => line.text).join("\n") : "";
    const message = {
      t: "lyrics",
      media: this.id,
      title: track.title,
      artist: track.artist,
      source: source ?? "Pier",
      state: state === "ready" ? (lrc ? "synced" : plain ? "plain" : "none") : state,
      ...(lrc ? { lrc } : plain ? { plain } : {}),
    };
    const told = JSON.stringify(message);
    if (told === this.sentLyrics) return;
    this.sentLyrics = told;
    this.post(message);
  }

  private now() {
    const state = getMusicState();
    const { shuffle, repeat } = getMusicTransport();
    const track = state.current;
    if (!track) return { kind: "none", can: {} };
    const radio = isRadioTrack(track);
    const more = state.queue.length > 1;
    return {
      kind: "track",
      uri: this.shelf.uriOf(track),
      title: track.title,
      artist: track.artist,
      image: track.artwork,
      playing: playing(state),
      position: state.currentTime,
      duration: state.duration || track.durationSeconds || 0,
      shuffle,
      smart: false,
      repeat: REPEATS[repeat],
      volume: Math.min(1, state.volume / musicVolumeCeiling(track.connectorId)),
      liked: radio ? null : isMusicLiked(state.likedIds, track),
      context: this.shelf.playingFrom,
      offline: !navigator.onLine,
      can: {
        prev: !radio,
        next: more || repeat !== "off",
        seek: !radio,
        shuffle: !radio,
        repeat: !radio,
        one: true,
        // Shuffled, the songs come in an order of their own.
        move: !shuffle,
        remove: true,
        add: true,
      },
    };
  }

  private async playList(uri: string, choose: (list: MusicTrack[]) => MusicTrack): Promise<void> {
    const run = ++this.fill;
    await this.shelf.play(
      uri,
      async (list) => {
        if (!list.length) throw new Error("No songs in here.");
        await playMusic(choose(list), list);
        this.shelf.playingFrom = uri;
        this.tell();
      },
      (songs, before) => {
        // Only while this list is still what plays.
        const held = new Set(getMusicState().queue.map(queueTrackKey));
        if (
          run !== this.fill ||
          ![before[0], before[before.length - 1]].every((song) => held.has(queueTrackKey(song)))
        )
          return false;
        appendMusicPlaylistPage(songs.filter((song) => !held.has(queueTrackKey(song))));
        return true;
      },
    );
  }

  private tellPlayer(): void {
    if (!this.playerReady) return;
    const now = this.now();
    // The place moves with every tick and is only read for what is not a song.
    const told = JSON.stringify({ ...now, position: 0 });
    const { queue, queueIndex } = getMusicState();
    const order = `${told}${queueIndex}${queue.map(queueTrackKey).join()}`;
    if (order === this.sentNow) return;
    this.sentNow = order;
    this.page?.__slPlayer?.recv({ t: "now", now });
    this.page?.__slPlayer?.recv({ t: "queue" });
  }

  private async fromLyrics(message: Message): Promise<unknown> {
    switch (message.op) {
      case "ready":
        this.lyricsReady = true;
        this.key = null;
        this.tellLyrics();
        this.fullscreenChanged();
        return true;
      case "seek": {
        const time = Math.max(0, Number(message.time) || 0);
        this.sought = { time, at: Date.now() };
        seekMusic(time);
        // The page stands still until it hears that the jump is done.
        this.later(() => this.tellLyrics(true), 40);
        return true;
      }
      case "pause":
        if (playing(getMusicState()) === !!message.on) toggleMusicPlayback();
        // For a moment the page believes its own press over what it is told.
        this.later(() => this.tellLyrics(), 1000);
        return true;
      case "skip":
        if (message.to === "next") nextMusic();
        else previousMusic();
        return true;
      case "frame":
        return this.cover ? { data: this.cover } : { error: "This song has no cover." };
      case "audio":
        return { error: "The sound of a song can’t be recorded." };
      case "home":
        return this.view.home();
      case "close":
        return this.view.close();
      case "full":
        return this.view.fullscreen(!!message.on);
      default:
        return null;
    }
  }

  private async fromPlayer(op: string, data: Message): Promise<unknown> {
    const state = getMusicState();
    const songs = (value: unknown) =>
      (Array.isArray(value) ? value : [value]).map((row) => this.shelf.trackOf(row));
    const found = (value: unknown): MusicTrack => {
      const [track] = songs(value);
      if (!track) throw new Error("That song is gone.");
      return track;
    };
    switch (op) {
      case "ready":
        this.playerReady = true;
        this.sentNow = "";
        this.fullscreenChanged();
        this.tellPlayer();
        return true;
      case "place":
        return true;
      case "cover":
        return null;
      case "playlists":
        return await this.shelf.playlists();
      case "recent":
        return state.recents.map((track) => this.shelf.row(track));
      case "albums":
        return await this.shelf.albums();
      case "songs":
        return await this.shelf.songs(
          String(data.uri),
          Number(data.offset) || 0,
          Number(data.limit) || 100,
        );
      case "search":
        return await this.shelf.search(String(data.q ?? ""));
      case "queue":
        return {
          queued: [],
          next: musicUpcoming(state.queue, state.queueIndex, NEXT_SHOWN, false).map((track) =>
            this.shelf.row(track),
          ),
        };
      case "add":
        for (const track of songs(data.t)) if (track) enqueueMusic(track);
        return true;
      case "remove": {
        const gone = new Set(songs(data.t).map((track) => track && queueTrackKey(track)));
        editMusicQueue(state.queue.filter((track) => !gone.has(queueTrackKey(track))));
        return true;
      }
      case "move": {
        const track = found(data.t);
        const by = (data.by ?? {}) as { before?: unknown; after?: unknown };
        const beside = found(by.before ?? by.after);
        const rest = state.queue.filter((one) => queueTrackKey(one) !== queueTrackKey(track));
        const at = rest.findIndex((one) => queueTrackKey(one) === queueTrackKey(beside));
        if (at < 0) throw new Error("That song is gone.");
        rest.splice(by.before ? at : at + 1, 0, track);
        editMusicQueue(rest);
        return true;
      }
      case "clear":
        editMusicQueue(state.current ? [state.current] : []);
        return true;
      case "jump":
        await playMusic(found(data.t), state.queue);
        return true;
      case "play": {
        const track = found(data.t);
        if (data.uri) await this.playList(String(data.uri), () => track);
        else {
          this.fill += 1;
          await playMusic(track, [track]);
          this.shelf.playingFrom = "";
          this.tell();
        }
        return true;
      }
      case "playAll":
        await this.playList(String(data.uri), (list) => {
          if (getMusicTransport().shuffle !== !!data.shuffle) toggleMusicShuffle();
          return list[data.shuffle ? Math.floor(Math.random() * list.length) : 0];
        });
        return true;
      case "toggle":
        return toggleMusicPlayback();
      case "next":
        return nextMusic();
      case "prev":
        return previousMusic();
      case "seek":
        return seekMusic(Number(data.value) || 0);
      case "shuffle":
        return toggleMusicShuffle();
      case "repeat":
        return cycleMusicRepeat();
      case "like":
        return toggleMusicLiked();
      case "volume": {
        const ceiling = musicVolumeCeiling(state.current?.connectorId);
        return setMusicVolume(Math.max(0, Math.min(1, Number(data.value) || 0)) * ceiling);
      }
      case "mute":
        if (state.volume > 0) this.loud = state.volume;
        return setMusicVolume(state.volume > 0 ? 0 : this.loud);
      default:
        throw new Error(`Not available: ${op}`);
    }
  }
}
