import { invoke, isTauri } from "@tauri-apps/api/core";
import type { PlayerBridge, PlayerSnapshot, TrackInfo } from "@/lib/player/bridge";
import { xtreamConnections } from "@/lib/iptv/xtream";
import { getPlaybackBuffered, getPlaybackPosition } from "@/lib/player/playback-clock";
import { isImageSubTrack } from "@/lib/player/sub-format";
import { isWindowsDesktop } from "@/lib/platform";
import { harborServer } from "@/lib/server/info";
import { embeddedSubIndex, getCuesAnySource, resolveReadableUrl } from "@/lib/subtitles/extract";
import { fetchAndParse, type SubCue } from "@/lib/subtitles/parser";
import { toSrt } from "@/lib/subtitles/serialize";
import type { OverlayStatus, PlayerPort, ShownLine, SublingWindow } from "./host";
import { LiveHold, memoryOf } from "./live-hold";
import { LiveSubs, type LiveInput } from "./live-subs";
import { MadeSession, type MadePlayer } from "./made";
import { askLiveSubtitles, madeTexts, mayDownloadSpeech } from "./made-texts";
import { cutAudio, cutFrame, embeddedLines, macEars, type MediaSource } from "./native";
import { baseLanguage, pictureRect, trackAddress, tracksForSubling } from "./player-tracks";
import { SoundCheck, type Heard, type SoundCheckPorts } from "./sound-check";
import { hearTalking, hearWords } from "./sound-hear";
import type { Timed, Timing } from "./sound-match";

/**
 * Harbor's player for Subling's overlay. Speaks the messages of Subling's own mpv bridge
 * (public/subling/mac/mpv-glue.js): the clock, the subtitles, the picture's place, and back:
 * seeks, pauses, speed, and pictures and sound for cards.
 */

export type LinkInput = {
  bridge: PlayerBridge;
  mediaId: string;
  title: string;
  source: MediaSource;
  live: boolean;
  offersMade: boolean;
  /** Move Subling's lines to fit the sound now and then (sound-check.ts). */
  soundMatch: boolean;
  /** Pier's own Auto sync is on: it times the subtitles it fetched itself. */
  autoSync: boolean;
  seekTo: (sec: number) => void;
  playPauseToggle: () => void;
  liveTv: LiveInput;
  /** Keeps where the words of a shown line were met. */
  met: (line: ShownLine) => void;
  /** The whole subtitles of this video were read (SRT), in one of the languages. */
  read: (lang: string, srt: string) => void;
  /** Other channels that play beside this one (Multiview), each with a connection of its own. */
  otherStreams?: number;
  /** Connects to the channel again, at the live edge. */
  reload: () => void;
};

/** Subtitles from the sound on the channel that is on, for the buttons over the picture. */
export type LiveStatus = {
  making: boolean;
  off: boolean;
  /** Standing still, to fall behind a little. */
  holding: boolean;
  /** Seconds behind live, held back on purpose. 0: not. */
  behind: number;
};

/** Said once since Pier was opened, per provider: every channel of it would say the same. */
const toldOneConnection = new Set<string>();
const LATE_KEY = "pier.subling.liveLate";
const FIRST_GUESS_SEC = { mac: 4, whisper: 8 };

const TICK_MS = 250;
const STATUS_EVERY = 2;
const LOOK_AHEAD_SEC = 480;
const SERVER_ASK_MS = 5000;
const SEEK_SETTLED_SEC = 1.5;
/** When a subtitle that gave no lines is read again. After the last one it counts as empty. */
const READ_AGAIN_MS = [4000, 15_000, 45_000];
/** A frame this close to now comes from the screen, without opening the stream again. */
const ON_SCREEN_SEC = 0.6;

export class SublingPlayerLink implements PlayerPort {
  private snap: PlayerSnapshot | null = null;
  private timer: ReturnType<typeof setInterval>;
  private unsubscribe: () => void;
  private ready = false;
  private ticks = 0;
  private seekGoal: number | null = null;
  /** The file that is open: a new number once the player loads what `media` names. */
  private file = { media: "", number: 0, loaded: true };
  private sentMedia = "";
  private sentTracks = "";
  private sentRect = "";
  private texts = new Map<string, Promise<string>>();
  private readsAgain = new Map<string, number>();
  private aheadUntil = { key: "", sec: 0, busy: false };
  private lastLine = "";
  private languages = { learning: "", native: "" };
  private made: MadeSession | null = null;
  private sound: SoundCheck | null = null;
  private soundKey = "";
  /** Lines run this much faster than written, besides the player's delay (mpv's sub-speed). */
  private subSpeed = 1;
  private hold: LiveHold | null = null;
  private madeFor = "";
  private liveSubs = new LiveSubs(
    () => this.input().liveTv,
    () => ({
      channel: this.input().mediaId,
      live: this.input().live,
      playing: this.playing() && !this.snap?.buffering,
      tracks: this.snap?.subtitleTracks ?? [],
      language: this.spoken(),
      making: !!this.made?.on,
    }),
    {
      check: (language) => macEars.check(language),
      connections: () => this.connections(),
      oneOnly: () => toldOneConnection.has(this.provider()),
      ask: askLiveSubtitles,
      start: (language) => this.frame()?.__slHarbor?.make?.(true, true, language) ?? false,
      stop: () => void this.frame()?.__slHarbor?.make?.(false, true),
    },
  );
  private sentLive = "";
  private soundCues = { key: "", cues: null as Promise<SubCue[]> | null };

  constructor(
    private frame: () => SublingWindow | null,
    private input: () => LinkInput,
    private box: () => { width: number; height: number },
    private onStatus: (status: OverlayStatus) => void,
    /** The picture has another place or size. */
    private onPicture: () => void,
    private onLive: (status: LiveStatus | null) => void = () => {},
  ) {
    this.unsubscribe = input().bridge.subscribe((snap) => this.onSnapshot(snap));
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  get title(): string {
    return this.input().title;
  }

  offersMade(): boolean {
    return this.input().offersMade;
  }

  met(line: ShownLine): void {
    const { live, mediaId, met } = this.input();
    // The next episode is on already, and this is still a line of the one before.
    if (!live && this.file.loaded && this.sentMedia.startsWith(`${mediaId}|`)) met(line);
  }

  /** Can Subling write subtitles for this video from its sound? */
  canMake(): boolean {
    return this.frame()?.SL?.makeSubs?.can() === true;
  }

  /** Asked for by hand. In the language that is spoken; `spoken` is for sound that has no name. */
  make(spoken?: string): void {
    const heard = baseLanguage(this.audio().lang);
    const language = heard && heard !== "und" ? heard : baseLanguage(spoken);
    const own = !language || language === baseLanguage(this.languages.learning);
    this.frame()?.SL?.makeSubs?.start(false, own ? undefined : language);
  }

  close(): void {
    this.sentTracks = "";
    this.liveSubs.close();
    this.made?.stop();
    this.stopSound();
    clearInterval(this.timer);
    this.unsubscribe();
  }

  private send(message: object): unknown {
    return this.frame()?.__slMpv?.recv(message);
  }

  // ---------------------------------------------------------------- Harbor → Subling

  private onSnapshot(snap: PlayerSnapshot): void {
    const before = this.snap;
    this.snap = snap;
    this.noteFile();
    if (!this.ready) return;
    if (before?.status !== snap.status || before?.rate !== snap.rate) this.sendState();
    if (before?.subText !== snap.subText) void this.sendLine();
    if (before?.subtitleTracks !== snap.subtitleTracks) this.sendTracks();
  }

  /** The next episode has its name before its file, and the subtitles until then are the last one's. */
  private noteFile(): void {
    const { mediaId } = this.input();
    if (this.file.media !== mediaId)
      this.file = { ...this.file, media: mediaId, loaded: !this.file.media };
    if (this.file.loaded || !this.snap) return;
    const { status, durationSec } = this.snap;
    if (status === "loading" || status === "idle" || !durationSec) {
      this.file = { media: mediaId, number: this.file.number + 1, loaded: true };
      this.texts.clear();
      this.readsAgain.clear();
    }
  }

  private tick(): void {
    this.noteFile();
    // Another channel: nothing of the one before may go on, least of all a picture held still.
    if (this.made && this.madeFor !== this.input().mediaId) this.made.stop();
    if (!this.ready || !this.snap) return;
    this.sendMedia();
    this.sendRect();
    this.sendState();
    if (this.ticks++ % STATUS_EVERY === 0) {
      const status = this.frame()?.__slHarbor?.status();
      if (status) {
        this.languages = { learning: status.learning, native: status.native };
        this.onStatus(status);
      }
      this.sendTracks();
      void this.lookAhead();
      this.soundTick();
      this.liveSubs.tick();
    }
    this.sendLive();
  }

  // ---------------------------------------------------------------- Subtitles from the sound, on live TV

  madeStopped(): void {
    this.setLiveOff(true);
  }

  private setLiveOff(off: boolean): void {
    const { live, mediaId, liveTv } = this.input();
    if (live && liveTv.made === "on" && liveTv.off.includes(mediaId) !== off)
      liveTv.setOff(mediaId, off);
  }

  /** One press over the picture: off for this channel, or on again. */
  switchLive(on: boolean): void {
    this.setLiveOff(!on);
    this.frame()?.__slHarbor?.make?.(on, false, this.spoken());
  }

  /** Asked for before the channel was there. false: not yet. */
  startLive(): boolean {
    if (!this.ready || !this.playing() || !this.sentMedia) return false;
    if (this.made?.on || this.snap?.subtitleTracks.some((track) => track.selected)) return true;
    if (this.frame()?.__slHarbor?.make?.(true, false, this.spoken()) !== true) return false;
    this.setLiveOff(false);
    return true;
  }

  backToLive(): void {
    const { bridge, reload, mediaId } = this.input();
    this.hold?.backToLive();
    const to = getPlaybackPosition() + getPlaybackBuffered() - 1.5;
    if (to - getPlaybackPosition() < 1) return;
    bridge.seek(to, "exact");
    // A player that can't jump inside what it has loaded connects again.
    setTimeout(() => {
      if (this.input().mediaId === mediaId && this.playing() && getPlaybackPosition() < to - 1)
        reload();
    }, 3000);
  }

  private sendLive(): void {
    const { live, mediaId, liveTv } = this.input();
    if (!live && !this.sentLive) return;
    const making = !!this.made?.on;
    const status: LiveStatus = {
      making,
      off: live && !making && liveTv.made === "on" && liveTv.off.includes(mediaId),
      holding: !!this.hold?.holding,
      behind: this.hold?.done ? Math.round(getPlaybackBuffered()) : 0,
    };
    const shown = live && !liveTv.replay && (status.making || status.off) ? status : null;
    const key = JSON.stringify(shown);
    if (key === this.sentLive) return;
    this.sentLive = key;
    this.onLive(shown);
  }

  /**
   * What the sound says it is, or the channel's country. Otherwise the person's own language: the
   * one being learned would write nonsense on every channel that doesn't speak it.
   */
  private spoken(): string {
    const spoken = baseLanguage(this.audio().lang);
    if (spoken && spoken !== "und") return spoken;
    return this.input().liveTv.language || this.languages.native;
  }

  private provider(): string {
    return /^\w+:\/\/[^/]+/.exec(this.media().url)?.[0] ?? "";
  }

  private connections(): Promise<number | null> {
    const others = this.input().otherStreams ?? 0;
    return xtreamConnections(this.media().url, AbortSignal.timeout(4000)).then(
      (most) => (most === null ? null : Math.max(1, most - others)),
      () => null,
    );
  }

  /** Not when watching together (everyone's picture would stop), nor for a replay. */
  private newHold(): LiveHold | null {
    const { live, liveTv, mediaId, bridge } = this.input();
    if (!live || liveTv.replay || liveTv.together) return null;
    return new LiveHold(
      {
        pause: () => bridge.pause("live subtitles"),
        play: () => void bridge.play({ reason: "live subtitles" }),
        choice: () => (this.input().liveTv.together ? "off" : this.input().liveTv.delay),
        expected: () =>
          Number(localStorage.getItem(LATE_KEY)) ||
          (isWindowsDesktop() ? FIRST_GUESS_SEC.whisper : FIRST_GUESS_SEC.mac),
        learned: (seconds) => localStorage.setItem(LATE_KEY, seconds.toFixed(1)),
      },
      memoryOf(mediaId),
    );
  }

  private playing(): boolean {
    return this.snap?.status === "playing";
  }

  /** 0 for live TV: its length grows as it plays, and Subling tells live from that. */
  private duration(): number {
    return this.input().live ? 0 : (this.snap?.durationSec ?? 0);
  }

  private sendMedia(): void {
    const snap = this.snap;
    const { mediaId, title } = this.input();
    const duration = this.duration();
    if (!snap || (!duration && !snap.firstFrameReady)) return;
    const key = `${mediaId}|${duration}|${snap.videoWidth}x${snap.videoHeight}`;
    if (key === this.sentMedia) return;
    if (!this.sentMedia.startsWith(`${mediaId}|`)) this.sentTracks = "";
    this.sentMedia = key;
    this.send({
      t: "media",
      id: mediaId,
      title,
      duration,
      w: snap.videoWidth,
      h: snap.videoHeight,
      time: getPlaybackPosition(),
      paused: !this.playing(),
    });
  }

  private sendState(): void {
    const snap = this.snap;
    if (!snap) return;
    const time = getPlaybackPosition();
    const settled =
      this.seekGoal !== null &&
      !snap.buffering &&
      Math.abs(time - this.seekGoal) < SEEK_SETTLED_SEC;
    if (settled) this.seekGoal = null;
    this.send({
      t: "state",
      time,
      // Waiting for data: Subling's clock stands still too.
      paused: !this.playing() || snap.buffering,
      speed: snap.rate,
      duration: this.duration(),
      restart: settled,
      eof: snap.status === "ended",
    });
  }

  private sendRect(): void {
    const rect = this.picturePlace();
    const key = JSON.stringify(rect);
    if (key === this.sentRect) return;
    this.sentRect = key;
    this.send({ t: "rect", ...rect });
    this.onPicture();
  }

  private media(): MediaSource {
    const { bridge, source } = this.input();
    return bridge.getLoadedMediaSource?.() ?? source;
  }

  /** A subtitle inside a stream: only its lines near the playhead are read. */
  private readsAsPlayed(track: TrackInfo): boolean {
    if (isImageSubTrack(track)) return false;
    return trackAddress(track) === null && /^https?:/i.test(this.media().url);
  }

  private key(track: TrackInfo): string {
    let hash = 0;
    for (const char of trackAddress(track) ?? track.id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
    return `${track.id}-${(hash >>> 0).toString(36)}`;
  }

  private async text(track: TrackInfo): Promise<string> {
    const { bridge, source } = this.input();
    let cues: SubCue[] = [];
    if (track.selected) {
      const found = await getCuesAnySource(bridge, source.url, source.headers);
      if (found.ok) cues = found.source.cues;
    } else {
      const address = await resolveReadableUrl(trackAddress(track) ?? "");
      if (address) cues = await fetchAndParse(address, { lang: track.lang });
    }
    const delay = track.selected ? (this.snap?.subDelaySec ?? 0) : 0;
    const speed = track.selected ? this.subSpeed : 1;
    return toSrt(
      delay || speed !== 1
        ? cues.map((c) => ({ ...c, start: c.start * speed + delay, end: c.end * speed + delay }))
        : cues,
    );
  }

  private sendTracks(): void {
    const snap = this.snap;
    if (!snap || !this.sentMedia) return;
    const { mediaId } = this.input();
    const tracks = tracksForSubling(snap.subtitleTracks, this.languages);
    const live = tracks.find((track) => track.selected && this.readsAsPlayed(track));
    const { number, loaded } = this.file;
    const key = [
      mediaId,
      number,
      snap.subDelaySec,
      this.subSpeed,
      ...tracks.map((t) => this.key(t)),
    ].join("|");
    if (key === this.sentTracks) return;
    this.sentTracks = key;
    this.lastLine = "";
    this.aheadUntil = { key: "", sec: 0, busy: false };
    const describe = (track: TrackInfo, text?: string) => ({
      key: `${this.key(track)}:${snap.subDelaySec}:${this.subSpeed}`,
      lang: track.lang ?? "",
      title: track.title ?? track.label,
      text,
    });
    const list = tracks.map((track) => describe(track));
    const liveKey = live ? describe(live).key : null;
    // Harbor's subtitles off: an empty list takes Subling's line away.
    this.send({ t: "tracks", media: mediaId, list, liveKey });
    for (const [index, track] of tracks.entries()) {
      if (track === live) continue;
      const { key: trackKey } = list[index];
      const fill = () => {
        if (!this.texts.has(trackKey)) this.texts.set(trackKey, this.text(track));
        this.texts
          .get(trackKey)!
          .then((text) => {
            if (this.sentTracks !== key) return;
            if (track.lang && text.trim() && loaded && !track.forced && !this.input().live)
              this.input().read(track.lang, text);
            list[index] = describe(track, text);
            this.send({ t: "tracks", media: mediaId, list, liveKey });
            if (!text.trim()) this.readAgain(trackKey, key, fill);
          })
          .catch(() => {
            // Also read again the next time the list changes.
            this.texts.delete(trackKey);
            this.readAgain(trackKey, key, fill);
          });
      };
      fill();
    }
    void this.sendLine();
  }

  /** A source that was slow or away for a moment gets a few more chances while the list stays. */
  private readAgain(trackKey: string, listKey: string, read: () => void): void {
    const tries = this.readsAgain.get(trackKey) ?? 0;
    if (tries >= READ_AGAIN_MS.length) return;
    this.readsAgain.set(trackKey, tries + 1);
    this.texts.delete(trackKey);
    setTimeout(() => {
      if (this.sentTracks === listKey) read();
    }, READ_AGAIN_MS[tries]);
  }

  private liveTrack(): TrackInfo | null {
    const track = this.snap?.subtitleTracks.find((t) => t.selected);
    return track && this.readsAsPlayed(track) ? track : null;
  }

  /** The line on screen, of a subtitle inside the stream. */
  private async sendLine(): Promise<void> {
    const text = this.snap?.subText;
    if (!text || !this.liveTrack()) return;
    const { mediaId } = this.input();
    const times = await this.lineTimes();
    // Another line came meanwhile, with a call of its own.
    if (!times || this.snap?.subText !== text || this.input().mediaId !== mediaId) return;
    const line = `${times.start}|${text}`;
    if (line === this.lastLine) return;
    this.lastLine = line;
    this.send({ t: "sub", media: mediaId, text, ...times });
  }

  /**
   * When the line on screen starts and ends. Asked of the player itself: around a jump its
   * separate events still carry the times of the line before.
   */
  private async lineTimes(): Promise<{ start: number; end?: number } | null> {
    const { bridge } = this.input();
    const { readProp } = bridge;
    if (!readProp) return { start: this.snap?.subStartSec || getPlaybackPosition() };
    const read = (name: string) => readProp(name).catch(() => null);
    for (let attempt = 0; attempt < 4; attempt++) {
      const before = await read("sub-text");
      const [start, end] = [await read("sub-start"), await read("sub-end")].map(Number);
      if (before && before === (await read("sub-text")))
        return start > 0 || end > 0 ? { start, end: end > start ? end : undefined } : null;
      await new Promise((done) => setTimeout(done, 80));
    }
    return null;
  }

  /** The next minutes of that subtitle, so the list, translations and "next line" work. */
  private async lookAhead(): Promise<void> {
    const track = this.liveTrack();
    const snap = this.snap;
    if (!track || !snap || this.input().live) return;
    const key = this.sentTracks;
    const now = getPlaybackPosition();
    const ahead = this.aheadUntil;
    if (ahead.busy) return;
    const covered = ahead.key === key && now > ahead.sec - LOOK_AHEAD_SEC && now < ahead.sec - 60;
    if (covered) return;
    const from = Math.max(0, now - 30);
    this.aheadUntil = { key, sec: from + LOOK_AHEAD_SEC, busy: true };
    const lines = await embeddedLines(
      this.media(),
      embeddedSubIndex(snap.subtitleTracks, track.id),
      from,
      LOOK_AHEAD_SEC,
    ).catch(() => []);
    if (this.sentTracks !== key) return;
    this.aheadUntil = { ...this.aheadUntil, busy: false };
    if (harborServer()) this.askAgainSoon();
    for (const line of lines) {
      const { subDelaySec: delay } = snap;
      const at = {
        start: line.start * this.subSpeed + delay,
        end: line.end * this.subSpeed + delay,
      };
      this.send({ t: "sub", media: this.input().mediaId, text: line.text, ...at });
    }
  }

  /** The server only knows the lines of the part it has made ready, which grows as it plays. */
  private askAgainSoon(): void {
    const { aheadUntil } = this;
    aheadUntil.busy = true;
    setTimeout(() => Object.assign(aheadUntil, { key: "", busy: false }), SERVER_ASK_MS);
  }

  // ---------------------------------------------------------------- Lines fitted to the sound

  private selectedText(): TrackInfo | null {
    const track = this.snap?.subtitleTracks.find((t) => t.selected) ?? null;
    return track && !isImageSubTrack(track) ? track : null;
  }

  /** One check per video and subtitle; off, live, or with Pier's Auto sync on its own track: none. */
  private soundTick(): void {
    const { soundMatch, autoSync, live, mediaId } = this.input();
    const track = this.selectedText();
    const wanted = soundMatch && !live && !!track && !(autoSync && track.external);
    const key = wanted && track ? `${mediaId}|${this.key(track)}` : "";
    if (key !== this.soundKey) {
      this.stopSound();
      this.soundKey = key;
      if (key) this.sound = new SoundCheck(this.soundPorts());
    }
    this.sound?.tick();
  }

  private stopSound(): void {
    this.sound?.stop();
    this.sound = null;
    this.soundCues = { key: "", cues: null };
    if (this.subSpeed !== 1) this.setSubSpeed(1);
  }

  private setSubSpeed(speed: number): void {
    this.subSpeed = speed;
    const { bridge } = this.input();
    if (bridge.capabilities().engine === "mpv" && isTauri())
      void invoke("mpv_set_property", { name: "sub-speed", value: speed }).catch(() => {});
    this.sentTracks = "";
  }

  private soundPorts(): SoundCheckPorts {
    return {
      position: () => getPlaybackPosition(),
      ready: () => {
        const snap = this.snap;
        return (
          !!snap &&
          this.playing() &&
          !snap.buffering &&
          (snap.durationSec ?? 0) > 0 &&
          !this.made &&
          !!this.selectedText()
        );
      },
      timing: () => ({ speed: this.subSpeed, delay: this.snap?.subDelaySec ?? 0 }),
      setTiming: ({ speed, delay }: Timing) => {
        if (speed !== this.subSpeed) this.setSubSpeed(speed);
        this.input().bridge.setSubDelay(delay);
      },
      lines: (from, to) => this.soundLines(from, to),
      hear: (from, to) => this.hearSound(from, to),
    };
  }

  /** The selected subtitle's lines with their written times. */
  private async soundLines(from: number, to: number): Promise<Timed[]> {
    const track = this.selectedText();
    const snap = this.snap;
    if (!track || !snap) return [];
    if (this.readsAsPlayed(track)) {
      const index = embeddedSubIndex(snap.subtitleTracks, track.id);
      return await embeddedLines(this.media(), index, Math.max(0, from), to - Math.max(0, from));
    }
    const key = this.key(track);
    if (this.soundCues.key !== key || !this.soundCues.cues) {
      const { bridge, source } = this.input();
      const cues = getCuesAnySource(bridge, source.url, source.headers).then((found) =>
        found.ok ? found.source.cues : [],
      );
      const asked = { key, cues };
      this.soundCues = asked;
      const forget = () => {
        if (this.soundCues === asked) this.soundCues = { key: "", cues: null };
      };
      // No lines are not kept: the next check, minutes later, reads them again.
      cues.then((found) => found.length || forget(), forget);
    }
    const cues = await this.soundCues.cues!;
    return cues.filter((c) => c.end > from && c.start < to);
  }

  /** Words where this computer can hear them; otherwise only where someone talks. */
  private async hearSound(from: number, to: number): Promise<Heard | null> {
    const media = this.media();
    // Hearing opens the video a second time, which an account for one stream answers by ending
    // the first. When a film's provider can't be asked, the picture comes first too.
    const most = await xtreamConnections(media.url, AbortSignal.timeout(4000)).catch(() =>
      /\/(?:movie|series)\//i.test(media.url) ? 1 : null,
    );
    if (most === 1) return null;
    const audio = this.audio();
    if (!harborServer()) {
      const language =
        baseLanguage(audio.lang) ||
        baseLanguage(this.selectedText()?.lang) ||
        this.languages.learning;
      if (language && language !== "und") {
        const base =
          Number(
            await this.input()
              .bridge.readProp?.("demuxer-start-time")
              .catch(() => null),
          ) || 0;
        const words = await hearWords(
          macEars,
          { media, audioIndex: audio.index, language, base },
          from,
          to,
        );
        if (words?.length) return { words };
      }
      if (!isTauri()) return null;
    }
    const talking = await hearTalking(media, audio.index, from, to);
    return talking ? { talking } : null;
  }

  /** Harbor's bars: the top one measured from the picture, the bottom one from the window. */
  chrome(shown: boolean, top: number, bottom: number): void {
    const fromPicture = Math.max(0, top - this.picturePlace().y);
    this.frame()?.__slHarbor?.chrome({ shown, top: fromPicture, bottom });
  }

  private audio(): { index: number; lang?: string } {
    const tracks = this.snap?.audioTracks.filter((track) => !track.external) ?? [];
    const at = tracks.findIndex((track) => track.selected);
    return { index: Math.max(0, at), lang: tracks[at]?.lang };
  }

  private picturePlace() {
    const snap = this.snap;
    return pictureRect(this.box(), {
      width: snap?.videoSourceWidth || snap?.videoWidth || 0,
      height: snap?.videoSourceHeight || snap?.videoHeight || 0,
    });
  }

  /** True when the pointer is over something of Subling's, which then takes the clicks. */
  pointer(x: number, y: number, inside: boolean): boolean {
    return this.ready && this.send({ t: "mouse", x, y, inside }) === true;
  }

  /** One of Subling's few keys that come before Harbor's while it shows subtitles. */
  wantsKey({ key, code, shiftKey, altKey }: KeyboardEvent): boolean {
    return this.frame()?.__slHarbor?.wants({ key, code, shiftKey, altKey }) ?? false;
  }

  pressKey({ key, code, shiftKey, altKey }: KeyboardEvent): boolean {
    return this.frame()?.__slHarbor?.key({ key, code, shiftKey, altKey }) ?? false;
  }

  // ---------------------------------------------------------------- Subling → Harbor

  async capture(): Promise<string> {
    return `data:image/jpeg;base64,${await this.picture(getPlaybackPosition(), 1280)}`;
  }

  private async picture(time: number, maxW: number): Promise<string> {
    const native = this.input().bridge.capabilities().engine === "mpv";
    if (native && Math.abs(getPlaybackPosition() - time) < ON_SCREEN_SEC) {
      const url = await invoke<string>("mpv_screenshot_data_url").catch(() => null);
      const small = url && (await shrink(url, maxW));
      if (small) return small;
    }
    return await cutFrame(this.media(), time, maxW);
  }

  /**
   * Subtitles made from the sound, asked for over the video (public/subling/host/overlay.js).
   * Gives back how to stop.
   */
  listen(language: string, asked: boolean, tell: (message: object) => void): () => void {
    this.made?.stop();
    const { bridge, live, mediaId, liveTv } = this.input();
    if (asked) this.setLiveOff(false);
    const player: MadePlayer = {
      picture: () => {
        const snap = this.snap;
        return {
          live: this.input().live,
          position: getPlaybackPosition(),
          duration: snap?.durationSec ?? 0,
          buffered: getPlaybackBuffered(),
          paused: snap?.status === "paused",
          waiting: !!snap?.buffering,
          broken: snap?.status === "error",
        };
      },
      media: () => this.media(),
      audio: () => this.audio(),
      startTime: async () =>
        Number(await bridge.readProp?.("demuxer-start-time").catch(() => null)) || 0,
      connections: () => this.connections(),
      // A child is not asked.
      mayDownload: async (wanted, megabytes) =>
        !(live && !asked && liveTv.child) && (await mayDownloadSpeech(wanted, asked, megabytes)),
    };
    const say = (message: object) => tell(live && !asked ? this.quieter(message) : message);
    this.hold = this.newHold();
    const session = new MadeSession(macEars, player, madeTexts, say, this.hold);
    this.made = session;
    this.madeFor = mediaId;
    void session.start(language, asked);
    return () => session.stop();
  }

  /** Begun by themselves: what passes is tried again without a word, and a rule is told once. */
  private quieter(message: object): object {
    const { type, message: text } = message as { type: string; message?: string };
    if (type !== "error") return message;
    if (text === madeTexts.oneConnection("")) {
      const provider = this.provider();
      if (toldOneConnection.has(provider)) return { type: "off" };
      toldOneConnection.add(provider);
      return message;
    }
    const passes = text === madeTexts.noSound("") || text === madeTexts.stopped("");
    return passes && this.liveSubs.again() ? { type: "off" } : message;
  }

  async handle(op: string, message: Record<string, unknown>): Promise<unknown> {
    const { bridge, seekTo, playPauseToggle } = this.input();
    switch (op) {
      case "ready":
        this.ready = true;
        this.sentMedia = this.sentTracks = this.sentRect = "";
        this.tick();
        return true;
      case "seek":
        this.seekGoal = Number(message.time);
        seekTo(this.seekGoal);
        return true;
      case "pause":
        if (this.playing() === Boolean(message.on)) playPauseToggle();
        return true;
      case "speed":
        bridge.setRate(Number(message.value));
        return true;
      case "frame":
        return { data: await this.picture(Number(message.time), Number(message.maxW)) };
      case "audio": {
        const { index } = this.audio();
        const { start, end } = message;
        return {
          data: await cutAudio(this.media(), Number(start), Number(end), index),
          ext: "ogg",
        };
      }
      default:
        return null;
    }
  }
}

async function shrink(url: string, maxW: number): Promise<string | null> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(maxW, image.naturalWidth);
  canvas.height = Math.round((image.naturalHeight * canvas.width) / image.naturalWidth);
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1] ?? null;
}
