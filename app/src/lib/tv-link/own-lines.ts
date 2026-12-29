import { stationText } from "@/lib/live-radio/stations";
import { canonical, LATEST_MOMENT, type Json, type SyncItems } from "./sync";
import { cleanText } from "./types";

/**
 * Reminders, scores, collections and radio stations, as every Pier app keeps them on GitHub. tools/parity/KEYS.md
 * describes the format, tools/parity/examples/own.json holds the examples all apps are tested
 * against.
 */
export const REMINDER = "rem|";
export const RATING = "rate|";
export const COLLECTION = "col|";
export const RADIO = "radio|";

/** What this device had after the last round. `v` is null for one that was taken off. */
export type KnownOwn = Record<string, { at: number; v: string | null }>;

export type OwnHere = {
  /** What is here now, as it is sent, and when it was last changed (0: nobody knows). */
  local: Record<string, { at: number; v: Json }>;
  /** Null before the first round. */
  known: KnownOwn | null;
  /** What somebody took off here, and when. Something that is only missing is not in it. */
  gone: Record<string, number>;
  /**
   * `local` holds what somebody chose and when, but other services write there too: a value older
   * than what is known came from one of those and is not a choice.
   */
  timed?: boolean;
};

export type OwnRound = {
  /** What the file is missing. */
  news: SyncItems;
  /** What to put here, or to take off (null), and the time it has in the file. */
  take: SyncItems;
  /** Times of what is known after this round, for everything that was looked at. */
  at: Record<string, number>;
  /** What was taken off here and the file does not say yet. */
  gone: Record<string, number>;
  /** The file would take away far more than a person does: nothing was taken or written. */
  stopped: boolean;
  /** What the file would take off and stays here for that reason. */
  held: string[];
};

const bag = (value: Json | undefined): Record<string, Json> =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};

/** A digest of what is held here; only this device ever sees it. */
export function stampOf(value: Json): string {
  const text = canonical(value);
  if (text.length <= 60) return text;
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  return `#${text.length}.${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

const past = (at: number, held: number): number => Math.min(LATEST_MOMENT, Math.max(at, held + 1));

/**
 * Adds up what the file and this device hold under one prefix. With `hold`, a round that would
 * take off far too many goes on without those: they stay as they are here.
 */
export function ownRound(prefix: string, items: SyncItems, here: OwnHere, hold = false): OwnRound {
  const first = here.known === null;
  const known = here.known ?? {};
  const round: OwnRound = { news: {}, take: {}, at: {}, gone: {}, stopped: false, held: [] };
  const keys = new Set(
    [...Object.keys(items), ...Object.keys(known), ...Object.keys(here.local)].concat(
      Object.keys(here.gone),
    ),
  );
  const lost: string[] = [];
  for (const key of keys) {
    if (!key.startsWith(prefix) || key.length === prefix.length) continue;
    const item = items[key];
    const own = here.local[key];
    const last = known[key];
    const send = (at: number, v: Json) => {
      round.at[key] = at;
      round.news[key] = { at, v: v === null ? null : { ...bag(item?.v), ...bag(v) } };
    };
    // One that is older than what was known was put back; what was known counts.
    const newer = item !== undefined && item.at > (last?.at ?? -1);
    // Taken off here and set again, or chosen again, after what the file says. The value may be the
    // one that is known.
    const again = Math.max((!first && here.gone[key]) || 0, (here.timed && own?.at) || 0);

    if (own) {
      const same = item && item.v !== null && covers(item.v, own.v);
      const changed = !last || last.v !== stampOf(own.v);
      if (same) {
        round.at[key] = Math.max(item.at, last?.at ?? 0);
        if (item.at < round.at[key]) send(round.at[key], own.v);
      } else if (!changed) {
        round.at[key] = last.at;
        if (!item || item.at < last.at) send(last.at, own.v);
        else if (newer && again > item.at) send(past(again, item.at), own.v);
        else if (newer) round.take[key] = item;
      } else if (last && here.timed && own.at <= last.at) {
        if (item) round.take[key] = item;
      } else {
        const at = last ? past(own.at, last.at) : Math.max(1, own.at);
        // One nobody here knew about yet is never taken off by a file.
        const theirs = newer && item.at >= at && (last || item.v !== null);
        if (theirs) round.take[key] = item;
        else send(past(at, item?.at ?? 0), own.v);
      }
      if (round.take[key]?.v === null) lost.push(key);
      continue;
    }

    const gone = first ? undefined : here.gone[key];
    if (!item) {
      // Taken off before the file ever had it: nothing to tell.
      if (gone !== undefined && last?.v) {
        send(past(gone, last.at), null);
        round.gone[key] = gone;
      }
    } else if (item.v === null) round.at[key] = item.at;
    else if (gone !== undefined && !(newer && item.at >= gone)) {
      send(past(gone, item.at), null);
      round.gone[key] = gone;
    } else if (last?.v === null && !newer) {
      send(last.at, null);
    } else round.take[key] = item;
  }
  if (lost.length > 20 && lost.length * 4 > Object.keys(here.local).length) {
    if (!hold) return { news: {}, take: {}, at: {}, gone: here.gone, stopped: true, held: [] };
    for (const key of lost) {
      delete round.take[key];
      round.at[key] = known[key].at;
    }
    round.held = lost;
  }
  return round;
}

/** Whether the file already says all that this device would send. */
function covers(theirs: Json, own: Json): boolean {
  const held = bag(theirs);
  return Object.entries(bag(own)).every(
    ([field, value]) => canonical(held[field] ?? null) === canonical(value),
  );
}

/** A name that may travel. An address never does. */
export function ownName(value: unknown, max = 200): string {
  const text = cleanText(value, max);
  return !text || text.includes("://") ? "" : text;
}

/** A title's id that may travel in a key. */
export const ownId = (id: unknown): id is string =>
  typeof id === "string" && id.length > 0 && id.length <= 200 && !/[\s|]|:\/\//.test(id);

export type SharedReminder = {
  name: string;
  type: "movie" | "series";
  episodes: boolean;
  seasons: boolean;
};

export function readReminder(value: Json): SharedReminder | null {
  const row = bag(value);
  const name = ownName(row.name);
  if (!name) return null;
  return {
    name,
    type: row.type === "movie" ? "movie" : "series",
    episodes: row.episodes === true,
    seasons: row.seasons === true,
  };
}

const KINDS = ["movie", "series", "anime", "manga"] as const;
export type SharedRating = { score: number; type: (typeof KINDS)[number]; name: string };

/** 0.5 to 10 in halves, more is better. */
export function readRating(value: Json): SharedRating | null {
  const row = bag(value);
  const { score } = row;
  if (typeof score !== "number" || !(score >= 0.5 && score <= 10)) return null;
  return {
    score: Math.round(score * 2) / 2,
    type: KINDS.find((kind) => kind === row.type) ?? "movie",
    name: ownName(row.name, 300),
  };
}

export type SharedStation = { name: string; country: string; language: string; tags: string[] };

/** A favorite radio station. Where it plays never travels: the directory is asked for that. */
export function readStationLine(value: Json): SharedStation | null {
  const row = bag(value);
  const name = stationText(row.name, 120);
  if (!name) return null;
  const country = stationText(row.country, 2).toUpperCase();
  const tags = Array.isArray(row.tags) ? row.tags.map((tag) => stationText(tag, 40)) : [];
  return {
    name,
    country: /^[A-Z]{2}$/.test(country) ? country : "",
    language: stationText(row.language, 60),
    tags: tags.filter(Boolean).slice(0, 12),
  };
}
