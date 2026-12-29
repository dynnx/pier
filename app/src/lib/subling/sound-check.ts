import {
  SoundTimeline,
  fitByTalking,
  fitWindow,
  shownAt,
  type Span,
  type Timed,
  type Timing,
  type WindowFit,
} from "./sound-match";

/**
 * Keeps Subling's lines in step with what is said while a film plays: now and then it hears a
 * stretch just ahead of the picture, matches it to the lines (sound-match.ts) and moves the lines.
 * The player's parts come in through `SoundCheckPorts`, so the timing is tested without one.
 */

export type Heard = { words: Timed[] } | { talking: Span[] };

export type SoundCheckPorts = {
  /** Where the picture is, and whether it plays a film (not live TV) with subtitles on. */
  position(): number;
  ready(): boolean;
  /** The timing the player has now. */
  timing(): Timing;
  setTiming(timing: Timing): void;
  /** The subtitle's lines with their written times, at least those written between `from` and `to`. */
  lines(from: number, to: number): Promise<Timed[]>;
  /** The sound between these video times, as words or as talking; null: can't hear it. */
  hear(from: number, to: number): Promise<Heard | null>;
  /** What happened, for the status line. */
  tell?(event: SoundCheckEvent): void;
};

export type SoundCheckEvent =
  | { type: "checked"; fit: WindowFit | null }
  | { type: "moved"; timing: Timing; by: number }
  | { type: "unable" };

export type SoundCheckOptions = {
  /** Seconds of playing before the first check. */
  firstAfter: number;
  /** Between checks once the lines fit. */
  every: number;
  /** After a check that found nothing. */
  retry: number;
  /** How much sound one check hears. */
  window: number;
};

export const SOUND_CHECK_DEFAULTS: SoundCheckOptions = {
  firstAfter: 15,
  every: 600,
  retry: 150,
  window: 90,
};

/** Lines are compared a little ahead of the picture, so a fix is in place before they show. */
const AHEAD = 3;
const SAME = 0.001;
/** The player tells its new delay a moment after it was set; for this long the old one is no choice. */
const TOLD_WITHIN = 5;

export class SoundCheck {
  private timeline = new SoundTimeline();
  private opts: SoundCheckOptions;
  private nextAt: number | null = null;
  private busy = false;
  private stopped = false;
  private misses = 0;
  /** The timing this set last: another one means the viewer moved the lines by hand. */
  private mine: Timing | null = null;
  /** The delay before the last move, while the player may still report it. */
  private untold: { delay: number; at: number } | null = null;
  private ports: SoundCheckPorts;

  constructor(ports: SoundCheckPorts, options: Partial<SoundCheckOptions> = {}) {
    this.ports = ports;
    this.opts = { ...SOUND_CHECK_DEFAULTS, ...options };
  }

  get running(): boolean {
    return this.busy;
  }

  stop(): void {
    this.stopped = true;
  }

  /** Called often (every second or so). Starts a check when one is due. */
  tick(): void {
    if (this.stopped || this.busy || !this.ports.ready()) return;
    const now = this.ports.position();
    const timing = this.ports.timing();
    if (this.mine && !same(timing, this.mine)) {
      if (
        this.untold &&
        Math.abs(timing.delay - this.untold.delay) < SAME &&
        Math.abs(now - this.untold.at) < TOLD_WITHIN
      )
        return;
      // Moved by hand: the viewer's choice stands for this video.
      this.stopped = true;
      return;
    }
    this.untold = null;
    if (this.nextAt === null) {
      this.timeline.reset(timing);
      this.nextAt = now + this.opts.firstAfter;
    }
    // A jump back starts the wait again from there.
    if (this.nextAt - now > Math.max(this.opts.every, this.opts.firstAfter) + 5)
      this.nextAt = now + this.opts.firstAfter;
    if (now < this.nextAt) return;
    this.busy = true;
    void this.check(now).finally(() => {
      this.busy = false;
    });
  }

  private async check(now: number): Promise<void> {
    const from = now + AHEAD;
    const to = from + this.opts.window;
    let fit: WindowFit | null = null;
    try {
      const heard = await this.ports.hear(from, to);
      if (this.stopped) return;
      if (!heard) {
        this.ports.tell?.({ type: "unable" });
        this.stopped = true;
        return;
      }
      const timing = this.ports.timing();
      // Written times that may show in the window, whatever the drift.
      const written = await this.ports.lines(
        (from - timing.delay) / timing.speed - 30,
        (to - timing.delay) / timing.speed + 30,
      );
      if (this.stopped) return;
      const shown = written
        .map((l) => ({ ...l, start: shownAt(l.start, timing), end: shownAt(l.end, timing) }))
        .filter((l) => l.end > from && l.start < to);
      fit =
        "words" in heard
          ? fitWindow(shown, heard.words, from, to)
          : fitByTalking(shown, heard.talking, from, to);
      this.ports.tell?.({ type: "checked", fit });
      if (fit && same(this.ports.timing(), timing)) {
        this.timeline.applied = timing;
        this.timeline.add(fit);
        const next = this.timeline.solve(this.ports.position());
        if (next) {
          const at = this.ports.position();
          const by = shownAt((at - timing.delay) / timing.speed, next) - at;
          this.mine = next;
          this.untold = { delay: timing.delay, at };
          this.timeline.applied = next;
          this.ports.setTiming(next);
          this.ports.tell?.({ type: "moved", timing: next, by });
        } else this.mine = timing;
      }
    } catch {
      fit = null;
    }
    this.misses = fit ? 0 : this.misses + 1;
    const wait = fit ? this.opts.every : this.misses >= 3 ? this.opts.every : this.opts.retry;
    this.nextAt = this.ports.position() + wait;
  }
}

function same(a: Timing, b: Timing): boolean {
  return Math.abs(a.speed - b.speed) < 1e-6 && Math.abs(a.delay - b.delay) < SAME;
}

// ------------------------------------------------------------------ talking from plain sound

/**
 * Where someone talks in mono samples: energy in the voice band well above the quiet parts,
 * short gaps filled. `offset`: the video time of the first sample.
 */
export function talkingSpans(samples: Float32Array, rate: number, offset = 0): Span[] {
  const frame = Math.round(rate * 0.03);
  if (frame <= 0 || samples.length < frame * 10) return [];
  // Voice band: a gentle high-pass at ~200 Hz and low-pass at ~3.5 kHz.
  const hp = Math.exp((-2 * Math.PI * 200) / rate);
  const lp = 1 - Math.exp((-2 * Math.PI * 3500) / rate);
  let prevIn = 0,
    prevHigh = 0,
    low = 0;
  const levels: number[] = [];
  let sum = 0,
    count = 0;
  for (let i = 0; i < samples.length; i++) {
    const high = hp * (prevHigh + samples[i] - prevIn);
    prevIn = samples[i];
    prevHigh = high;
    low += lp * (high - low);
    sum += low * low;
    if (++count === frame) {
      levels.push(10 * Math.log10(sum / frame + 1e-12));
      sum = 0;
      count = 0;
    }
  }
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.15)];
  const loud = sorted[Math.floor(sorted.length * 0.95)];
  if (loud - floor < 6) return [];
  const bar = Math.max(-55, floor + Math.min(12, (loud - floor) * 0.45));
  const step = frame / rate;
  const spans: Span[] = [];
  levels.forEach((level, i) => {
    if (level < bar) return;
    const start = offset + i * step;
    const last = spans.at(-1);
    if (last && start - last.end < 0.3) last.end = start + step;
    else spans.push({ start, end: start + step });
  });
  return spans.filter((s) => s.end - s.start >= 0.2);
}

/** Ogg Opus (as Subling's sound cuts come) to mono samples at 16 kHz; nothing is played. */
export async function decodeSound(base64: string): Promise<Float32Array> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const context = new OfflineAudioContext(1, 1, 16000);
  const audio = await context.decodeAudioData(bytes.buffer);
  if (audio.numberOfChannels === 1) return audio.getChannelData(0);
  const out = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += data[i] / audio.numberOfChannels;
  }
  return out;
}

export const SOUND_RATE = 16000;
