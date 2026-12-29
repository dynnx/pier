import { detectCountryFromGroup } from "@/lib/iptv/country-detect";
import type { TrackInfo } from "@/lib/player/bridge";
import type { DelayChoice } from "./live-hold";
import type { EarsCheck } from "./made";
import { baseLanguage } from "./player-tracks";

/**
 * Subtitles made from the sound on live TV, by themselves: when they begin, when they don't, and
 * the one question before the first time.
 */

/** "ask" until the question was answered. */
export type LiveMade = "ask" | "on" | "off";

export type LiveInput = {
  made: LiveMade;
  delay: DelayChoice;
  /** Channels where they were turned off. */
  off: string[];
  child: boolean;
  /** Watching together: a stop here would stop everyone. */
  together: boolean;
  /** A programme from before, on a channel that keeps them: not live. */
  replay: boolean;
  /** Of the channel's country, "" where that isn't known. */
  language: string;
  setMade(made: LiveMade): void;
  setOff(channel: string, off: boolean): void;
};

export type LivePlayer = {
  channel: string;
  live: boolean;
  playing: boolean;
  tracks: TrackInfo[];
  /** The language spoken, as far as that is known. */
  language: string;
  making: boolean;
};

export type LivePorts = {
  check(language: string): Promise<EarsCheck>;
  connections(): Promise<number | null>;
  /** null: closed, or gone with the channel. */
  ask(check: EarsCheck, language: string): Promise<boolean | null>;
  /** The picture broke off when the sound was read beside it: not by themselves there again. */
  oneOnly(): boolean;
  /** false: Subling isn't ready for it yet. */
  start(language: string): boolean;
  /** Without a word to the person. */
  stop(): void;
};

const SETTLE_MS = 4000;
const AGAIN_MS = 15_000;
const MOST_TRIES = 3;
/** Longer than this, and it had gone well. */
const WELL_MS = 300_000;
const MOST_OFF = 300;

/** Asked since Pier was opened, answered or not. */
let asked = false;
export const forgetQuestion = () => (asked = false);

/** The channel's own subtitles: shown now, or in a language that fits. */
export function hasOwnSubtitles(tracks: TrackInfo[], language: string): boolean {
  return tracks.some((track) => {
    if (track.selected) return true;
    if (track.external || track.forced) return false;
    const own = baseLanguage(track.lang);
    return !own || own === "und" || own === baseLanguage(language);
  });
}

/** The language of a channel's country, from its group ("ES | Deportes") or a name like "US: News". */
export function channelLanguage(group: string, name: string): string {
  const code = (
    detectCountryFromGroup(group) ??
    (/^[^|:]+[|:]/.test(name) ? detectCountryFromGroup(name) : null)
  )?.code;
  if (code === "ARABIC") return "ar";
  if (!code || !/^[A-Z]{2}$/.test(code)) return "";
  return new Intl.Locale(`und-${code}`).maximize().language;
}

export function withOff(channels: string[], channel: string, off: boolean): string[] {
  const rest = channels.filter((id) => id !== channel);
  return off ? [...rest, channel].slice(-MOST_OFF) : rest;
}

export class LiveSubs {
  private channel = "";
  private since = 0;
  private wait = SETTLE_MS;
  private tries = 0;
  private begun = 0;
  private busy = false;
  private closed = false;
  /** They were begun here, not by the person. */
  byItself = false;

  constructor(
    private input: () => LiveInput,
    private player: () => LivePlayer,
    private ports: LivePorts,
  ) {}

  close(): void {
    this.closed = true;
  }

  /** They ended for a reason that may pass, like lost internet. true: they are tried again. */
  again(): boolean {
    if (Date.now() - this.begun > WELL_MS) this.tries = 0;
    if (!this.byItself || this.tries >= MOST_TRIES) return false;
    this.since = 0;
    this.wait = AGAIN_MS;
    this.busy = false;
    return true;
  }

  tick(): void {
    const now = this.player();
    const input = this.input();
    if (now.channel !== this.channel) {
      Object.assign(this, { channel: now.channel, since: 0, wait: SETTLE_MS, tries: 0 });
      Object.assign(this, { busy: false, byItself: false });
    }
    if (!now.live || input.replay) return;
    const own = hasOwnSubtitles(now.tracks, now.language);
    if (now.making) {
      // Some channels tell of their subtitles only after a while.
      if (own && this.byItself) {
        this.byItself = false;
        this.busy = true;
        this.ports.stop();
      }
      return;
    }
    if (this.busy || own || input.made === "off" || input.off.includes(now.channel)) return;
    if (input.made === "ask" && (asked || input.child)) return;
    if (!now.playing) {
      this.since = 0;
      return;
    }
    if (!now.language || this.ports.oneOnly()) return;
    this.since ||= Date.now();
    if (Date.now() - this.since < this.wait) return;
    if (input.made === "ask") {
      this.busy = true;
      void this.ask(now.channel, now.language).catch(() => {});
    } else if (this.ports.start(now.language)) {
      this.busy = true;
      this.byItself = true;
      this.tries++;
      this.begun = Date.now();
    }
  }

  private async ask(channel: string, language: string): Promise<void> {
    const check = await this.ports.check(language);
    // Not worth a question where they can't be made.
    if (!check.ok || (await this.ports.connections()) === 1) return;
    if (asked || this.closed || this.player().channel !== channel) return;
    if (this.input().made !== "ask") return void (this.busy = false);
    asked = true;
    const yes = await this.ports.ask(check, language);
    // Without an answer it is asked again after the next start.
    if (yes !== null) this.input().setMade(yes ? "on" : "off");
    this.busy = false;
  }
}
