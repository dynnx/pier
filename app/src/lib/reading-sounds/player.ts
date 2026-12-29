import { SOUND_RATE, type Layer, type ReadingSound } from "./make";

export type SoundWish = {
  /** Null when nothing is picked or no reader is open. */
  sound: ReadingSound | null;
  /** 0 to 1. */
  volume: number;
  /** Something else is to be heard now. */
  hold: boolean;
};

const COME_SECONDS = 0.9;
const GO_SECONDS = 0.12;
const GONE_MS = 1_200;

/** Half way on the slider sounds about half as loud. */
const loudness = (volume: number) => 2 * Math.min(1, Math.max(0, volume)) ** 1.8;

/** Made off the page's own thread, once each time a sound is picked. */
export function makeInWorker(kind: ReadingSound): Promise<Layer[]> {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Layer[]>) => {
      worker.terminate();
      done(data);
    };
    worker.onerror = () => {
      worker.terminate();
      fail(new Error("The sound could not be made"));
    };
    worker.postMessage(kind);
  });
}

function newContext(): AudioContext | null {
  const Context =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return Context ? new Context() : null;
}

/** One sound with the card it plays on. Everything is let go of together. */
type Playing = { kind: ReadingSound; context: AudioContext; gain: GainNode; ready: boolean };

/** Keeps the picked sound going softly, and quiet the moment something else is to be heard. */
export class ReadingSoundPlayer {
  private wish: SoundWish = { sound: null, volume: 0, hold: false };
  private playing: Playing | null = null;
  private resting: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly openContext: () => AudioContext | null = newContext,
    private readonly make: (kind: ReadingSound) => Promise<Layer[]> = makeInWorker,
  ) {}

  /** May be asked the same over and over, and then does nothing. */
  set(wish: SoundWish): void {
    const { sound, volume, hold } = this.wish;
    if (sound === wish.sound && volume === wish.volume && hold === wish.hold) return;
    this.wish = wish;
    if (this.playing && this.playing.kind !== wish.sound) this.end(this.playing);
    if (!this.playing && wish.sound && !wish.hold) this.begin(wish.sound);
    this.follow();
  }

  /** The person clicked or typed, which is when a page may start to make a sound. */
  touched(): void {
    const { sound, hold } = this.wish;
    if (sound && !hold && this.playing && this.playing.context.state !== "running") this.follow();
  }

  private begin(kind: ReadingSound): void {
    let context: AudioContext | null = null;
    try {
      context = this.openContext();
    } catch {
      /* no sound on this device */
    }
    if (!context) return;
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(context.destination);
    const playing: Playing = { kind, context, gain, ready: false };
    this.playing = playing;
    this.make(kind)
      .then((layers) => {
        if (this.playing !== playing) return;
        for (const [left, right] of layers) {
          const buffer = context.createBuffer(2, left.length, SOUND_RATE);
          buffer.copyToChannel(left, 0);
          buffer.copyToChannel(right, 1);
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.loop = true;
          source.connect(gain);
          source.start();
        }
        playing.ready = true;
        this.follow();
      })
      .catch(() => {
        if (this.playing === playing) this.playing = null;
        void context.close().catch(() => {});
      });
  }

  private follow(): void {
    const { playing, wish } = this;
    if (!playing) return;
    clearTimeout(this.resting);
    const { context } = playing;
    if (wish.hold) {
      this.fade(playing, 0, GO_SECONDS);
      this.resting = setTimeout(() => void context.suspend().catch(() => {}), GONE_MS);
      return;
    }
    if (context.state !== "running") void context.resume().catch(() => {});
    if (playing.ready) this.fade(playing, loudness(wish.volume), COME_SECONDS);
  }

  private fade({ context, gain }: Playing, level: number, seconds: number): void {
    const now = context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.setTargetAtTime(level, now, seconds);
  }

  private end(playing: Playing): void {
    clearTimeout(this.resting);
    this.playing = null;
    this.fade(playing, 0, GO_SECONDS);
    setTimeout(() => void playing.context.close().catch(() => {}), GONE_MS);
  }
}
