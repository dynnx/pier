import type { CastDevice } from "@/lib/tv-cast/devices";
import type { CastMedia } from "@/lib/tv-cast/media";

/** A film on another screen, as the part of Pier that sent it there sees it. */
export type CastSeen = {
  media: CastMedia;
  /** What it takes to find that screen again; a desktop has nothing to say here. */
  device: CastDevice | null;
  position: number;
  duration: number;
  playing: boolean;
  /** Another number with every answer of that screen. */
  word: number;
};

export type CastSource = {
  read: () => CastSeen | null;
  /** The last film may still run: the screen stopped answering, or it wasn't told to stop. */
  lost: () => boolean;
  /** Asks the screen again. False: it plays something else or nothing. Throws without an answer. */
  rejoin: (media: CastMedia, device: CastDevice | null) => Promise<boolean>;
  stop: () => Promise<unknown>;
  /** The film can't go on without Pier, so nothing is to be counted for the time it was closed. */
  endsWithPier?: () => boolean;
};

/** What the daily limit needs to know at every look. */
export type CastTimeHouse = {
  /** The child whose profile is on. */
  child: string | null;
  /** The child with the player open here: that time is counted already. */
  watching: string | null;
  /** Seconds left today, or Infinity without a limit. */
  left: (id: string) => number;
  count: (id: string, seconds: number) => void;
};

type Note = Omit<CastSeen, "word"> & {
  profile: string;
  /** By the clock: when the screen was last heard of. */
  heard: number;
  /** Seconds counted without hearing from it. */
  blind: number;
};

/** Never in a backup: it is about a screen in this house, now. */
const KEY = "harbor.cast.time.v1";
/** A channel has no end, so without an answer no more than this counts. */
const BLIND_MAX = 2 * 3600;
const ASK_EVERY = 15;
const SAVE_EVERY = 5;
/** The clock ran on this much more than Pier did: this device was asleep. */
const SLEPT = 60;

function load(): Note | null {
  try {
    const note = JSON.parse(localStorage.getItem(KEY) ?? "null") as Note | null;
    if (!note || typeof note.profile !== "string" || !note.media) return null;
    return [note.position, note.duration, note.heard, note.blind].every(Number.isFinite)
      ? note
      : null;
  } catch {
    return null;
  }
}

/** How many of the `seconds` that began at `from` belong to the day of `now`. */
function ofToday(from: number, seconds: number, now: number): number {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const before = Math.max(0, midnight - from) / 1000;
  return Math.max(0, Math.min(seconds - before, (now - midnight) / 1000));
}

/**
 * Counts a child's time while a film they sent to another screen runs without the player open here,
 * and stops it there when the time is up. What it knows is kept, so closing Pier doesn't make the
 * rest of the film free.
 */
export class CastTime {
  private note = load();
  /** A film that a grown-up started. */
  private theirs: CastMedia | null = null;
  private last: number | null = null;
  private lastClock = 0;
  /** From when the time is still to be counted, after Pier was closed or asleep. */
  private away: number | null = this.note?.heard ?? null;
  /** The answer that was already there then. */
  private stale = -1;
  private word = -1;
  private asked = this.note ? -Infinity : 0;
  private asking = false;
  private saved = 0;
  private stopping = false;
  /** It didn't answer the question whether the film still runs. */
  private silent = false;

  constructor(
    private readonly source: CastSource,
    private readonly time: () => number = () => performance.now(),
    private readonly clock: () => number = Date.now,
  ) {}

  tick(house: CastTimeHouse): void {
    const now = this.time() / 1000;
    const clock = this.clock();
    const passed = this.last === null ? 0 : Math.max(0, now - this.last);
    if (this.last !== null && this.note && this.away === null) {
      if ((clock - this.lastClock) / 1000 > passed + SLEPT) {
        this.away = this.lastClock;
        this.stale = this.word;
      }
    }
    this.last = now;
    this.lastClock = clock;

    const seen = this.source.read();
    if (seen && seen.media !== this.note?.media && seen.media !== this.theirs) {
      this.theirs = house.child ? null : seen.media;
      this.away = null;
      const { word: _, ...rest } = seen;
      this.keep(house.child ? { ...rest, profile: house.child, heard: clock, blind: 0 } : null);
    }
    const { note } = this;
    if (!note) return;
    if (seen && seen.media === note.media) this.follow(note, seen, passed, now, house);
    else if (this.away !== null || this.silent || this.source.lost())
      this.guess(note, passed, now, house);
    else this.keep(null);
  }

  private follow(note: Note, seen: CastSeen, passed: number, now: number, house: CastTimeHouse) {
    if (this.away !== null) {
      if (seen.word === this.stale) return;
      const moved = seen.position - note.position;
      this.settle(note, house, note.media.live || moved < 0 ? Infinity : moved);
    } else if (seen.playing) this.charge(note, passed, house);
    const { position, duration, playing, device } = seen;
    this.word = seen.word;
    this.silent = false;
    const changed = playing !== note.playing;
    Object.assign(note, { position, playing, device, heard: this.clock(), blind: 0 });
    note.duration = duration || note.duration;
    if (changed || now - this.saved >= SAVE_EVERY) this.keep(note);
    if (house.left(note.profile) <= 0 && !this.stopping) {
      this.stopping = true;
      void this.source
        .stop()
        .catch(() => {})
        .finally(() => (this.stopping = false));
    }
  }

  /** Nothing is heard from the screen, so the film is taken to run to its end. */
  private guess(note: Note, passed: number, now: number, house: CastTimeHouse): void {
    if (this.away === null && note.playing) {
      const seconds = Math.min(passed, this.rest(note));
      this.charge(note, seconds, house);
      note.position += seconds;
      note.blind += seconds;
      note.heard = this.clock();
      if (now - this.saved >= SAVE_EVERY) this.keep(note);
    }
    if (this.away === null && this.rest(note) <= 0) return this.keep(null);
    if (this.asked === 0) this.asked = now;
    if (this.asking || now - this.asked < ASK_EVERY) return;
    this.asked = now;
    this.asking = true;
    void this.source
      .rejoin(note.media, note.device)
      .catch(() => null)
      .then((on) => {
        this.asking = false;
        if (note !== this.note) return;
        if (on) {
          // What it says about the moment comes with the next look.
          this.stale = -1;
          return;
        }
        if (this.away !== null && on === false && this.source.endsWithPier?.()) {
          this.away = null;
        } else if (this.away !== null) {
          const seconds = this.settle(note, house, Infinity);
          Object.assign(note, { heard: this.clock(), blind: note.blind + seconds });
          note.position += seconds;
          this.keep(note);
        }
        // It answered: that film is over.
        if (on === false) this.keep(null);
        else this.silent = true;
      });
  }

  private rest(note: Note): number {
    return note.media.live || note.duration <= 0
      ? BLIND_MAX - note.blind
      : note.duration - note.position;
  }

  /** Counts the time Pier was away, and says how much of the film that was. */
  private settle(note: Note, house: CastTimeHouse, moved: number): number {
    const from = this.away ?? this.clock();
    this.away = null;
    // A clock that went back says nothing about how long it was.
    const gap = this.clock() < from ? Infinity : (this.clock() - from) / 1000;
    const known = Number.isFinite(moved);
    if (!known && !note.playing) return 0;
    const seconds = Math.max(0, Math.min(gap, known ? moved : this.rest(note)));
    this.charge(note, ofToday(from, seconds, this.clock()), house);
    return seconds;
  }

  private charge(note: Note, seconds: number, house: CastTimeHouse): void {
    if (house.watching === note.profile) return;
    const some = Math.min(seconds, Math.max(0, house.left(note.profile)));
    if (some > 0) house.count(note.profile, some);
  }

  private keep(note: Note | null): void {
    if (note !== this.note) {
      this.asked = 0;
      this.silent = false;
    }
    this.note = note;
    this.saved = this.last ?? 0;
    try {
      if (note) localStorage.setItem(KEY, JSON.stringify(note));
      else localStorage.removeItem(KEY);
    } catch {
      return;
    }
  }
}
