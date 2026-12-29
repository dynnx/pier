/**
 * Live TV held back a little, so that a subtitle made from the sound is there when it is said.
 *
 * The picture and its sound stand still once, for as many seconds as the lines come late, while
 * the player goes on loading. Then both play on from where they were: they are one stream, so
 * they can't drift apart. Nothing in the player itself has to change for this, and unlike a jump
 * back it needs no part of the stream that has been thrown away and shows nothing twice.
 */

export type DelayChoice = "auto" | "off" | "3" | "5" | "10" | "15";

/** What is remembered of a channel while it is on, also when the player takes another shape. */
export type HoldMemory = {
  stops: number;
  held: number;
  /** Not held back (again): the person went back to live, or this stream can't be. */
  over: boolean;
  seen: number;
};

export type HoldPicture = {
  position: number;
  /** Seconds loaded past the position: on live TV, how far behind it plays. */
  buffered: number;
  paused: boolean;
  waiting: boolean;
  broken: boolean;
};

export type HoldPlayer = {
  pause(): void;
  play(): void;
  choice(): DelayChoice;
  /** The seconds this computer needed the last time. */
  expected(): number;
  learned(seconds: number): void;
};

export const LEAST_SEC = 3;
export const MOST_SEC = 15;
const MARGIN_SEC = 0.7;
/** Once, and twice more when that was not enough or the stream broke off. */
const MOST_STOPS = 3;
const BETWEEN_STOPS_MS = 25_000;
/** Some streams come in pieces of 10 seconds. */
const GIVE_UP_SEC = 8;
const LOST_MS = 5000;
const SLEPT_MS = 5000;
const NEVER_PAUSED_SEC = 1.5;
const FORGET_MS = 120_000;

const clamp = (seconds: number) => Math.min(MOST_SEC, Math.max(LEAST_SEC, seconds));

const channels = new Map<string, HoldMemory>();

export function memoryOf(channel: string): HoldMemory {
  const now = Date.now();
  for (const [key, memory] of channels) if (now - memory.seen > FORGET_MS) channels.delete(key);
  const memory = channels.get(channel) ?? { stops: 0, held: 0, over: false, seen: now };
  memory.seen = now;
  channels.set(channel, memory);
  return memory;
}

let standing: LiveHold | null = null;

/**
 * For whatever pauses by itself (the window put away, the sleep timer) and only acts on a picture
 * that plays: one standing still for its subtitles does play, and now stays paused. true: it was so.
 */
export function pauseForGood(): boolean {
  return standing?.leavePaused() ?? false;
}

export class LiveHold {
  /** The picture is behind: lines can go out before they are said. */
  done = false;
  private stood: { at: number; need: number; loaded: number; seen: boolean } | null = null;
  private late: number[] = [];
  private lastStop = 0;
  private lastTick = 0;
  private lowSince = 0;
  private last = { position: 0, buffered: 0 };
  private jumpedAt = 0;
  private chosen: DelayChoice | null = null;

  constructor(
    private player: HoldPlayer,
    private memory: HoldMemory,
  ) {}

  get holding(): boolean {
    return this.stood !== null;
  }

  get held(): number {
    return this.memory.held;
  }

  /** How long after it was said a word came, on the picture's clock. Below 0: in time. */
  came(late: number): void {
    if (this.stood) return;
    this.late = [...this.late, late].slice(-4);
    if (this.late.length === 4 && this.player.choice() === "auto")
      this.player.learned(clamp(this.memory.held + Math.max(...this.late) + MARGIN_SEC));
  }

  /** `ready`: the sound is being read and its place on the picture's clock is known. */
  tick(picture: HoldPicture, ready: boolean): void {
    const now = Date.now();
    const slept = this.lastTick > 0 && now - this.lastTick > SLEPT_MS;
    this.lastTick = now;
    this.memory.seen = now;
    this.choose(!picture.paused && !picture.broken);
    if (this.stood) this.standing(picture, now, slept);
    else if (!picture.paused && !picture.waiting && !picture.broken)
      this.playing(picture, now, ready);
    this.last = { position: picture.position, buffered: picture.buffered };
  }

  /** The person wants to see it live: no more delay on this channel. */
  backToLive(): void {
    this.memory.over = true;
    this.release();
    this.done = false;
    this.memory.held = 0;
  }

  leavePaused(): boolean {
    if (!this.stood) return false;
    // If enough was loaded by the time it goes on, it is as far behind as was wanted.
    this.memory.held += this.stood.need;
    this.stood = null;
    standing = null;
    this.lastStop = Date.now();
    return true;
  }

  /** Never leaves the picture standing. */
  stop(): void {
    this.release();
    this.done = false;
  }

  private choose(playing: boolean): void {
    const choice = this.player.choice();
    if (choice === this.chosen) return;
    if (this.chosen !== null) {
      Object.assign(this.memory, { over: false, stops: 0 });
      this.lastStop = 0;
      if (choice === "off") this.stop();
      const more = Number(choice) - this.memory.held;
      if (playing && this.done && more >= 1) this.hold(more);
    }
    this.chosen = choice;
  }

  private playing(picture: HoldPicture, now: number, ready: boolean): void {
    const { position, buffered } = picture;
    const jump = position - this.last.position;
    if (this.last.position > 0 && jump > 1.5 && jump <= this.last.buffered + 2) this.jumpedAt = now;
    const choice = this.player.choice();
    if (this.done && this.lost(buffered, now)) return;
    if (choice === "off" || this.memory.over) return;
    if (this.done) {
      if (choice === "auto") this.correct(now);
      return;
    }
    if (!ready) return;
    // The player was closed for a moment, or made small: it is as far behind as it was.
    if (this.memory.held && buffered >= this.memory.held * 0.6) {
      this.done = true;
      return;
    }
    if (!this.mayStop(now)) return;
    this.memory.held = 0;
    this.hold(choice === "auto" ? clamp(this.player.expected()) : Number(choice));
  }

  private mayStop(now: number): boolean {
    return (
      this.memory.stops < MOST_STOPS && (!this.lastStop || now - this.lastStop > BETWEEN_STOPS_MS)
    );
  }

  /** What was loaded is gone: a new connection, or someone went closer to live. */
  private lost(buffered: number, now: number): boolean {
    if (buffered >= this.memory.held * 0.4) {
      this.lowSince = 0;
      return false;
    }
    this.lowSince ||= now;
    if (now - this.lowSince < LOST_MS) return false;
    this.lowSince = 0;
    this.done = false;
    this.memory.held = 0;
    // By hand, or by a player that keeps to live by itself: it stays there.
    if (this.jumpedAt && now - this.jumpedAt < LOST_MS * 2) this.memory.over = true;
    return true;
  }

  private correct(now: number): void {
    if (this.late.length < 3 || this.late.filter((late) => late > 0.8).length < 3) return;
    const more = Math.min(Math.max(...this.late) + MARGIN_SEC, MOST_SEC - this.memory.held);
    if (more >= 1 && this.mayStop(now)) this.hold(more);
  }

  private hold(need: number): void {
    this.memory.stops++;
    this.late = [];
    this.stood = { at: Date.now(), need, loaded: this.last.buffered, seen: false };
    standing = this;
    this.player.pause();
  }

  private standing(picture: HoldPicture, now: number, slept: boolean): void {
    const stood = this.stood!;
    const seconds = (now - stood.at) / 1000;
    if (slept || picture.broken) return this.release();
    if (picture.paused) stood.seen = true;
    else if (stood.seen || seconds > NEVER_PAUSED_SEC) {
      // Someone pressed play, or this player can't stand still.
      return this.giveUp();
    }
    if (seconds < stood.need) return;
    if (picture.buffered - stood.loaded >= stood.need / 2) {
      this.memory.held += stood.need;
      this.release();
      this.done = true;
    } else if (seconds >= stood.need + GIVE_UP_SEC) {
      // It loads nothing while it stands: the lines come as they always did.
      this.giveUp();
    }
  }

  /** What was held back before stays: the picture is still that far behind. */
  private giveUp(): void {
    this.memory.over = true;
    this.release();
  }

  private release(): void {
    if (!this.stood) return;
    this.stood = null;
    if (standing === this) standing = null;
    this.lastStop = Date.now();
    this.player.play();
  }
}
