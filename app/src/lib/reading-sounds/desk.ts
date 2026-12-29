import type { ReadingSound } from "./make";
import type { SoundWish } from "./player";

export type ReaderNow = {
  sound: ReadingSound;
  volume: number;
  /** In a hidden layer behind another page, or behind another window. */
  away: boolean;
  /** Something else is to be heard, also by a reader that is away. */
  voice: boolean;
};

/** The sound is kept this long after the last reader closes, for the next one to go on with. */
const KEEP_MS = 1_500;

/** One sound for every open reader: a book put aside does not quiet the manga on screen. */
export class ReadingSoundDesk {
  private readers = new Map<object, ReaderNow>();
  private last: SoundWish = { sound: null, volume: 0, hold: true };
  private leaving: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly player: { set(wish: SoundWish): void; touched(): void }) {}

  set(reader: object, now: ReaderNow): void {
    this.readers.set(reader, now);
    this.ask();
  }

  leave(reader: object): void {
    this.readers.delete(reader);
    this.ask();
  }

  touched(): void {
    this.player.touched();
  }

  private ask(): void {
    clearTimeout(this.leaving);
    const open = [...this.readers.values()];
    if (!open.length) {
      this.player.set({ ...this.last, hold: true });
      this.leaving = setTimeout(() => {
        this.last = { sound: null, volume: 0, hold: true };
        this.player.set(this.last);
      }, KEEP_MS);
      return;
    }
    const { sound, volume } = open[open.length - 1];
    const hold = open.some((reader) => reader.voice) || open.every((reader) => reader.away);
    this.last = { sound, volume, hold };
    this.player.set(this.last);
  }
}
