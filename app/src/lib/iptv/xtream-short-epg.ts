import { fetchXtreamShortEpg, type XtreamCreds } from "./xtream";
import type { EpgIndex, EpgProgram, IptvChannel } from "./types";

// An Xtream account without a full guide still tells what is on, one channel at a time and only a
// few programmes ahead. So only the channels on screen are asked, and again when those are over.

/** Resellers often allow few connections, and the pictures want some too. */
const AT_ONCE = 3;
const NOTHING_FOR_MS = 30 * 60_000;
const AGAIN_AFTER_MS = 60_000;
const SOONEST_MS = 5 * 60_000;
const SHOW_EVERY_MS = 150;
/** After this many failures in a row the provider is left alone, longer each time. */
const GIVES_UP_AFTER = 6;
/** The pause while there are channels that were never asked: those may well have an answer. */
const SHORT_REST_MS = 30_000;
const LONGEST_WAIT_MS = 60 * 60_000;

const onScreen = new Map<symbol, { channels: IptvChannel[]; behind: boolean }>();
const changed = new Set<() => void>();

/** Says which channels a view shows now, or that it is gone. Those `behind` come after the others. */
export function setGuideRows(view: symbol, channels: IptvChannel[] | null, behind = false): void {
  onScreen.delete(view);
  if (channels?.length) onScreen.set(view, { channels, behind });
  for (const fn of changed) fn();
}

/** Where a channel's programmes are kept. One without a guide id has only its own. */
export const guideKey = (ch: Pick<IptvChannel, "id" | "tvgId">): string => ch.tvgId || ch.id;

export class ShortGuide {
  private readonly creds: XtreamCreds;
  private readonly sourceId: string;
  private programs = new Map<string, EpgProgram[]>();
  /** When the next programmes of a guide key are needed. */
  private due = new Map<string, number>();
  /** By stream: when it was asked, when it may be asked again, and how often it was refused. */
  private asked = new Map<string, { at: number; again: number; refused: number }>();
  private asking = new Set<string>();
  private failures = 0;
  private works = false;
  private restsFrom = 0;
  private restsUntil = 0;
  private stopping: AbortController | null = null;
  private pages = 0;
  private next: ReturnType<typeof setTimeout> | undefined;
  private showing: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();
  private index: EpgIndex | null = null;

  constructor(creds: XtreamCreds, sourceId: string) {
    this.creds = creds;
    this.sourceId = sourceId;
  }

  current = (): EpgIndex | null => this.index;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** Asks for what is on screen until every page that called this has called what it got back. */
  run(): () => void {
    if (this.pages++ === 0) {
      this.stopping = new AbortController();
      changed.add(this.look);
      window.addEventListener("online", this.startAfresh);
    }
    this.look();
    return () => {
      if (--this.pages > 0) return;
      this.stopping?.abort();
      this.stopping = null;
      changed.delete(this.look);
      window.removeEventListener("online", this.startAfresh);
      clearTimeout(this.next);
      this.asking.clear();
    };
  }

  /** What failed without a connection says nothing about the provider. */
  private startAfresh = (): void => {
    this.failures = this.restsUntil = 0;
    for (const [streamId, one] of this.asked) if (one.refused) this.asked.delete(streamId);
    this.look();
  };

  private look = (): void => {
    const signal = this.stopping?.signal;
    if (!signal) return;
    clearTimeout(this.next);
    const now = Date.now();
    let soonest = Infinity;
    const wanted: { key: string; streamId: string; at: number; turn: number }[] = [];
    // The view that changed last is the one being looked at.
    const views = [...onScreen.values()].reverse();
    for (const { channels, behind } of [
      ...views.filter((v) => !v.behind),
      ...views.filter((v) => v.behind),
    ])
      for (const ch of channels) {
        const streamId = this.streamOf(ch);
        const key = guideKey(ch);
        if (!streamId || this.asking.has(key)) continue;
        const asked = this.asked.get(streamId);
        const due = Math.max(this.due.get(key) ?? 0, asked?.again ?? 0);
        if (due > now) soonest = Math.min(soonest, due);
        else
          wanted.push({
            key,
            streamId,
            at: asked?.at ?? 0,
            turn: (asked?.refused ? 2 : 0) + (behind ? 1 : 0),
          });
      }
    let turns = wanted;
    if (this.restsUntil > now) {
      turns = wanted.filter((one) => one.at === 0);
      const until = turns.length
        ? Math.min(this.restsUntil, this.restsFrom + SHORT_REST_MS)
        : this.restsUntil;
      if (until > now) return this.lookAgainAt(until);
      soonest = Math.min(soonest, this.restsUntil);
    }
    // The refused go last, or a few that are always refused would keep the others waiting.
    for (const { key, streamId } of turns.sort((a, b) => a.turn - b.turn || a.at - b.at)) {
      // Two channels can share a guide id.
      if (this.asking.has(key)) continue;
      if (this.asking.size >= AT_ONCE) return;
      void this.ask(key, streamId, signal);
    }
    if (soonest < Infinity) this.lookAgainAt(soonest);
  };

  private lookAgainAt(at: number): void {
    this.next = setTimeout(this.look, Math.min(LONGEST_WAIT_MS, at - Date.now()));
  }

  private streamOf(ch: IptvChannel): string | null {
    const prefix = `${this.sourceId}::xt::`;
    const id = ch.id.startsWith(prefix) ? ch.id.slice(prefix.length) : "";
    return /^\d+$/.test(id) ? id : null;
  }

  private async ask(key: string, streamId: string, signal: AbortSignal): Promise<void> {
    this.asking.add(key);
    const rows = await fetchXtreamShortEpg(this.creds, streamId, signal);
    if (signal.aborted) return;
    this.asking.delete(key);
    const now = Date.now();
    const before = this.asked.get(streamId)?.refused ?? 0;
    if (!rows) {
      const wait = Math.min(LONGEST_WAIT_MS, AGAIN_AFTER_MS * 2 ** before);
      this.asked.set(streamId, { at: now, again: now + wait, refused: before + 1 });
      // A channel refused before says nothing about a provider that answers for others.
      if (!before || !this.works) this.failures++;
      const over = this.failures - GIVES_UP_AFTER;
      if (over >= 0) {
        this.works = false;
        this.restsFrom = now;
        this.restsUntil = now + AGAIN_AFTER_MS * Math.min(10, over + 1);
      }
    } else {
      this.failures = this.restsUntil = 0;
      this.works = true;
      const again = rows.length ? 0 : now + NOTHING_FOR_MS;
      this.asked.set(streamId, { at: now, again, refused: 0 });
      if (rows.length) {
        this.programs.set(
          key,
          rows
            .map((r) => ({ ...r, channelTvgId: key, category: null, iconUrl: null }))
            .sort((a, b) => a.startMs - b.startMs),
        );
        this.show();
      }
      // From the start of the last one there is nothing to show as next.
      const last = this.programs.get(key)?.at(-1)?.startMs ?? 0;
      if (rows.length) this.due.set(key, Math.max(last, now + SOONEST_MS));
    }
    this.look();
  }

  private show(): void {
    this.showing ??= setTimeout(() => {
      this.showing = undefined;
      this.index = { byChannel: new Map(this.programs), fetchedAt: Date.now() };
      for (const fn of this.listeners) fn();
    }, SHOW_EVERY_MS);
  }
}

let latest: ShortGuide | null = null;
let latestOf = "";

/** The guide of this account. It keeps what it learned while the page is away. */
export function shortGuideOf(sourceId: string, creds: XtreamCreds): ShortGuide {
  const of = JSON.stringify([sourceId, creds]);
  if (!latest || latestOf !== of) {
    latest = new ShortGuide(creds, sourceId);
    latestOf = of;
  }
  return latest;
}
