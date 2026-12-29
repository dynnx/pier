import { knownTime } from "@/lib/cloud/clock";
import { clearedAt, restoredAt } from "./cleared";
import { holdBatches, readHeld, trimHeld, type HeldRemovals } from "./held-batches";
import {
  addsTitles,
  beyondEnd,
  changedList,
  hasRoom,
  isCut,
  joinedList,
  knownList,
  knownOnGitHub,
  listIsPart,
  maybePart,
  readKnown,
  takenOffList,
  putBackPastEnd,
  tookList,
  withoutLog,
  withoutPutBack,
  type KnownList,
} from "./list-log";
import { findLost, lostAt } from "./lost";
import { answer, refuse, type LinkAnswer } from "./types";

// Choices kept the same on an iPhone and its screens. Every value is held with the moment
// it changed, and whatever happened last wins, so it doesn't matter how often or in which
// order devices talk. Values nobody here understands are kept and passed on untouched.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
/**
 * `v: null` means taken off, or back to how it started. With `h` a person took it off, which no
 * sign-out, lost store or restore can say.
 */
export type SyncItem = { at: number; v: Json; h?: 1 };
export type SyncItems = Record<string, SyncItem>;

/** What is remembered between two syncs. */
export type SyncBook = {
  items: SyncItems;
  /** What this app's own stores held at the last look; only a difference from this is a change. */
  marks: Record<string, string>;
  /** Lines that have been looked at before. */
  lines: string[];
  /** By line, when its store was last found unreadable and the line was started over. */
  lost?: Record<string, number>;
  /** By line, when its store was last emptied for this device only. */
  cleared?: Record<string, number>;
  /** By line, the store that last had something in it. */
  kept?: Record<string, string>;
  /** By line, the store that was last looked at. */
  store?: Record<string, string>;
  /** When what stayed behind in another store last changed, for when that one is used again. */
  left?: Record<string, number>;
  /** When a backup brought a place back. It keeps its own time, but beats a removal before this. */
  back?: Record<string, number>;
  /** Removals of an older app that are not carried out: too many at one time. */
  held?: HeldRemovals;
  /** For lines that join: how each of the others last had a list, by who it is and by key. */
  known?: Record<string, Record<string, KnownList>>;
  /** For lines that join: titles past the end of what travels that the others may have. Only for
   * this device. */
  beyond?: Record<string, string[]>;
  /** For lines that join: when titles past the end of what travels were put on a list. Only for
   * this device. */
  putBack?: Record<string, Record<string, number>>;
  /** For lines that join: lists that may be only a part of what the others have. Only for this
   * device. A book without it is from an older version. */
  part?: string[];
  /** The storage its stores are in, for a book that is kept somewhere else; see vault-book.ts. */
  storage?: string;
  /** What was being given to the stores, with its time and its mark ("" for taken off), and the
   * value of a line that joins. Only still here when the app closed halfway, or while a line that
   * is `late` works on it. */
  placing?: Record<string, { at: number; mark: string; h?: 1; v?: Json; whole?: true }>;
};

export type SyncLine = {
  /** A whole key, or the start of a family of keys when it ends with "|". */
  key: string;
  /** Null while the store can't answer yet. */
  read: () => Record<string, Json> | null;
  /**
   * `at`: when each value changed where it came from, for stores that keep their own time.
   * `before`: what the devices last agreed on. Whatever isn't in it never left this one.
   * `agreed`: every value now, for a line with `fit`; also those that couldn't be placed here.
   */
  write: (
    changes: Record<string, Json>,
    at?: Record<string, number>,
    before?: Record<string, Json>,
    agreed?: Record<string, Json>,
  ) => void;
  /** Not sent until it has been changed once. */
  start?: Json;
  /** The part of a value that counts as a change; all of it when absent. */
  mark?: (value: Json) => Json;
  /** When a value that was there before the first sync last changed, if the store knows. */
  when?: (key: string) => number | undefined;
  /** `when` counts for later changes too: a place kept while nobody looked is as old as it is. */
  timed?: boolean;
  /** `when` counts for what wasn't here at the last look: another browser on the same Pier Server
   * put it there, and it may have been taken off elsewhere since. */
  whenNew?: boolean;
  /** When a person last chose what is here, such as a film added while it was still on the
   * watchlist. No value changes, but it is newer than a removal made before it. */
  again?: () => Record<string, number>;
  /** Offer what couldn't be placed again, such as a channel of a list that is still loading. */
  retry?: boolean;
  /**
   * `write` is only done a while later, such as after a download or a sign-in; `read` answers null
   * until then. What it placed keeps the time it came with.
   */
  late?: boolean;
  /**
   * Of a `late` value that isn't there although nothing is being placed: "wait" when it failed a
   * moment ago, "again" when the others should give it once more, "done" to leave it.
   */
  unplaced?: (key: string) => "wait" | "again" | "done";
  /**
   * Puts right what `read` gave while some of `known` isn't here: what the devices last agreed on,
   * without what was taken off here since the last look.
   */
  fit?: (held: Record<string, Json>, known: Record<string, Json>) => Record<string, Json>;
  /** True when what a value belongs to is gone from here, so its absence says nothing. */
  away?: (key: string) => boolean;
  /** True when what it belongs to is still here and only the value was lost: the others give it
   * again. */
  lacks?: (key: string) => boolean;
  /**
   * When a person took this off here, or null when nobody did. With it, only that is told to the
   * others: that something is no longer in the store says nothing by itself.
   */
  takenOff?: (key: string) => number | null;
  /** What a person took off that `read` leaves out, by its key: that is told too. */
  gone?: () => Record<string, number>;
  /**
   * When a person took this off in their account with another app: `at` by that account, and it was
   * still there at `since`. It never counts as taken off by hand here.
   */
  takenElsewhere?: (key: string) => { at: number; since: number } | null;
  /** When it was taken off at a service only and stayed on here, which counts as put on then. */
  stillOn?: (key: string) => number | null;
  /** Where it is kept, and whether that is missing or can't be read. */
  store?: () => { name: string; lost: boolean };
  /** Every newer item from another device, also one the store already agrees with. */
  heard?: (key: string, value: Json, at: number) => void;
  /** What the store holds now, so that taking it off is over. */
  back?: (keys: string[]) => void;
  /**
   * The values are lists of titles, `{ name, items: [{ id, … }] }`. One that two devices changed
   * keeps what was done on both, instead of only the newer of the two.
   */
  joins?: boolean;
  /** For lists that are shortened to travel: all titles of the one under this key. */
  holds?: (key: string) => Set<string> | null;
  /** The older key of the same setting, held by another line. Of the two the newer one counts. */
  twin?: string;
  /** The store holds more than it was given, and the others should hear of that. */
  grown?: (given: Json, own: Json) => boolean;
  /**
   * What a key's value belongs to, when only one of its keys counts at a time: the episodes of a
   * title. Taking one off then takes off all that is older, also what is heard of later.
   */
  group?: (key: string) => string;
  /** For large or secret values: `read` gives a short stamp and this the value. */
  load?: (key: string) => Json | undefined;
};

export const SYNC_BODY_MAX = 512 * 1024;
const MAX_ITEMS = 2000;
const MAX_KEY = 300;
export const MAX_VALUE = 64 * 1024;
const MAX_BIG_VALUE = 420 * 1024;
const ANSWER_MAX = 400 * 1024;
const REMOVALS_KEPT_MS = 90 * 86_400_000;
/** Times above this can't be counted up one by one any more. The same in LinkSync.swift. */
export const LATEST_MOMENT = 4_503_599_627_370_496;
/** Pictures: left out of ordinary answers, and only kept where there is a line for them. */
const BIG = ["theme.art|"];
/** Stremio already carries these between two devices that are both signed in to it. */
const STREMIO_CARRIES = ["watch|", "watchlist|"];

export const emptyBook = (): SyncBook => ({ items: {}, marks: {}, lines: [], part: [] });

const bytes = (text: string): number => new TextEncoder().encode(text).length;
const starts = (key: string, list: readonly string[]): boolean =>
  list.some((prefix) => key === prefix || (prefix.endsWith("|") && key.startsWith(prefix)));
/** The other key of the same setting, and the line that holds it. */
function twinOf(lines: readonly SyncLine[], key: string): { key: string; line: SyncLine } | null {
  const other =
    lines.find((line) => line.key === key)?.twin ?? lines.find((line) => line.twin === key)?.key;
  const line = other === undefined ? undefined : ownerOf(lines, other);
  return other !== undefined && line ? { key: other, line } : null;
}

const isBig = (key: string): boolean => starts(key, BIG);

/** The same text for the same value, however its fields are ordered. */
export function canonical(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

/** One value under its own key. */
export function one(
  key: string,
  start: Json,
  read: () => Json | undefined,
  write: (value: Json) => void,
): SyncLine {
  return {
    key,
    start,
    read: () => {
      const value = read();
      return value === undefined ? null : { [key]: value };
    },
    write: (changes) => write(changes[key]),
  };
}

export function ownerOf(lines: readonly SyncLine[], key: string): SyncLine | undefined {
  return (
    lines.find((line) => line.key === key) ??
    lines
      .filter((line) => line.key.endsWith("|") && key.startsWith(line.key))
      .sort((a, b) => b.key.length - a.key.length)[0]
  );
}

function validKey(key: string): boolean {
  // eslint-disable-next-line no-control-regex
  return key.length > 0 && key.length <= MAX_KEY && !/[\u0000-\u001f\u007f]/.test(key);
}

const fits = (key: string, value: Json): boolean =>
  bytes(JSON.stringify(value)) <= (isBig(key) ? MAX_BIG_VALUE : MAX_VALUE);

/**
 * A time from another clock, kept as it is however far ahead: held back to now, the same old change
 * would look new at every exchange and undo whatever was chosen here since. A change made here
 * goes one past it (`look`).
 */
export const heardAt = (at: number): number => Math.min(at, LATEST_MOMENT);

/** The lines whose removals say whether a person made them. */
const SAYS_BY_HAND = ["watch|", "watchlist|"];

/** A removal, with the mark of the one it comes from. */
const removal = (at: number, h?: unknown): SyncItem =>
  h === 1 ? { at, v: null, h } : { at, v: null };

/** Items as they came over the network or from disk. */
export function readItems(raw: unknown, max = MAX_ITEMS): SyncItems {
  const items: SyncItems = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return items;
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= max) break;
    const row = value as Partial<SyncItem> | null;
    if (!validKey(key) || key === "__proto__" || !row || typeof row !== "object") continue;
    if (typeof row.at !== "number" || !Number.isFinite(row.at) || row.at < 0) continue;
    if (row.v === undefined || !fits(key, row.v)) continue;
    const at = heardAt(Math.trunc(row.at));
    items[key] = row.v === null ? removal(at, row.h) : { at, v: row.v };
    count += 1;
  }
  return items;
}

function timesOf(
  book: Partial<SyncBook>,
  name: "lost" | "cleared" | "left" | "back",
): Partial<SyncBook> {
  const held = book[name];
  if (!held || typeof held !== "object") return {};
  return {
    [name]: Object.fromEntries(Object.entries(held).filter(([, at]) => typeof at === "number")),
  };
}

export function readBook(raw: string | null, _now?: number): SyncBook {
  try {
    const parsed = JSON.parse(raw ?? "") as Partial<SyncBook>;
    const marks = parsed.marks && typeof parsed.marks === "object" ? parsed.marks : {};
    const items = readItems(parsed.items);
    return {
      items,
      marks: Object.fromEntries(
        Object.entries(marks).filter(([, mark]) => typeof mark === "string"),
      ),
      lines: Array.isArray(parsed.lines)
        ? parsed.lines.filter((line): line is string => typeof line === "string")
        : [],
      ...timesOf(parsed, "lost"),
      ...timesOf(parsed, "cleared"),
      ...timesOf(parsed, "left"),
      ...timesOf(parsed, "back"),
      ...readHeld(parsed.held),
      ...(parsed.known && { known: readKnown(parsed.known) }),
      ...(parsed.beyond && typeof parsed.beyond === "object" ? { beyond: parsed.beyond } : {}),
      ...(parsed.putBack && typeof parsed.putBack === "object" ? { putBack: parsed.putBack } : {}),
      part: Array.isArray(parsed.part)
        ? parsed.part.filter((key): key is string => typeof key === "string")
        : Object.keys(items)
            .filter((key) => maybePart(items[key].v))
            .sort(),
      ...(typeof parsed.storage === "string" ? { storage: parsed.storage } : {}),
      ...(parsed.kept && typeof parsed.kept === "object" ? { kept: parsed.kept } : {}),
      ...(parsed.store && typeof parsed.store === "object" ? { store: parsed.store } : {}),
      ...(parsed.placing && typeof parsed.placing === "object"
        ? {
            placing: Object.fromEntries(
              Object.entries(parsed.placing).filter(
                ([, was]) => typeof was?.at === "number" && typeof was.mark === "string",
              ),
            ),
          }
        : {}),
    };
  } catch {
    return emptyBook();
  }
}

/** Long values are compared by a digest, which only this device ever sees. */
function markOf(line: SyncLine, value: Json): string {
  const own = line.joins ? withoutLog(value) : value;
  const text = canonical(line.mark ? line.mark(own) : own);
  return text.length <= 40 ? text : digest(text);
}

function digest(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `#${text.length}.${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** The newest moment among everything of one group, or only among its removals. */
function groupMoment(
  book: SyncBook,
  lines: readonly SyncLine[],
  line: SyncLine,
  removals = false,
): Map<string, number> {
  const out = new Map<string, number>();
  if (!line.group) return out;
  for (const [key, { at, v }] of Object.entries(book.items)) {
    if ((removals && v !== null) || ownerOf(lines, key) !== line) continue;
    const name = line.group(key);
    out.set(name, Math.max(out.get(name) ?? 0, at));
  }
  return out;
}

/** The newest thing still there in the group of `key`, itself left out. */
function rivalOf(
  book: SyncBook,
  lines: readonly SyncLine[],
  line: SyncLine,
  key: string,
  among: SyncItems = {},
): string | undefined {
  const group = line.group?.(key);
  const all: SyncItems = { ...book.items, ...among };
  return Object.keys(all)
    .filter((name) => name !== key && all[name].v !== null && ownerOf(lines, name) === line)
    .filter((name) => line.group?.(name) === group)
    .sort((a, b) => all[b].at - all[a].at)[0];
}

/**
 * Whether this was played here after `at`, though not told: a play that ends about where the last
 * one did is no change. It is one now, or it would stay on this device only.
 */
function playedSince(
  book: SyncBook,
  line: SyncLine,
  key: string,
  at: number,
  now: number,
): boolean {
  if (!line.timed || !(key in book.marks)) return false;
  const own = Math.min(now, line.when?.(key) ?? 0);
  const known = Math.max(at, book.items[key]?.at ?? 0);
  const v = own > known ? line.read()?.[key] : undefined;
  if (v === undefined) return false;
  book.items[key] = { at: own, v };
  return true;
}

/** What was told from here, by timed line and group, so that a big library is walked once. */
function groupsOf(
  book: SyncBook,
  lines: readonly SyncLine[],
): Map<SyncLine, Map<string, string[]>> {
  const all = new Map<SyncLine, Map<string, string[]>>();
  for (const key of Object.keys(book.marks)) {
    const line = ownerOf(lines, key);
    if (!line?.timed || !line.group) continue;
    const groups = all.get(line) ?? new Map<string, string[]>();
    all.set(line, groups);
    const group = line.group(key);
    groups.set(group, [...(groups.get(group) ?? []), key]);
  }
  return all;
}

/**
 * Whether a removal at `at` passes by what a backup brought back later, which then counts from
 * that moment. A removal that only makes room for a newer place in its group doesn't.
 */
function outlives(
  book: SyncBook,
  lines: readonly SyncLine[],
  line: SyncLine | undefined,
  key: string,
  at: number,
  now: number,
  among?: SyncItems,
): boolean {
  const item = book.items[key];
  const back = book.back?.[key] ?? 0;
  if (!line || !item || item.v === null) return false;
  if (playedSince(book, line, key, at, now)) return true;
  if (back < at) return false;
  const rival = rivalOf(book, lines, line, key, among);
  if (rival && (among?.[rival] ?? book.items[rival]).at >= at) return false;
  book.items[key] = { ...item, at: Math.max(back, at + 1) };
  return true;
}

/**
 * What is older than a removal of its group goes as well, when one of the two is new here. It
 * gets the time just before that removal, so every device ends up with the same, and what took its
 * place at that very moment still counts when it comes in a later answer. A removal from a clock
 * that runs ahead can't tell what came before it.
 */
function cover(
  book: SyncBook,
  lines: readonly SyncLine[],
  line: SyncLine,
  incoming: ReadonlySet<string>,
  now: number,
): string[] {
  if (!line.group) return [];
  const removed = groupMoment(book, lines, line, true);
  const byHand = new Set<string>();
  for (const [key, { at, h }] of Object.entries(book.items))
    if (h && ownerOf(lines, key) === line && removed.get(line.group(key)) === at)
      byHand.add(line.group(key));
  const fresh = new Set([...incoming].map(line.group));
  const out: string[] = [];
  for (const [key, item] of Object.entries(book.items)) {
    if (item.v === null || ownerOf(lines, key) !== line) continue;
    const group = line.group(key);
    const at = removed.get(group) ?? 0;
    if (!fresh.has(group) || at <= item.at || at > now) continue;
    if (outlives(book, lines, line, key, at, now)) continue;
    book.items[key] = removal(at - 1, byHand.has(group) ? 1 : 0);
    out.push(key);
  }
  return out;
}

/** Of a value on its way to its store. A key or a sign-in is never written out. */
const placedMark = (line: SyncLine, value: Json | undefined): string =>
  value === null || value === undefined
    ? ""
    : line.load
      ? digest(canonical(value))
      : markOf(line, value);

function heldBy(
  book: SyncBook,
  lines: readonly SyncLine[],
  line: SyncLine,
): Record<string, Json> | null {
  const held = line.read();
  if (!held || !line.fit) return held;
  const known: Record<string, Json> = {};
  for (const [key, { v }] of Object.entries(book.items))
    if (v !== null && ownerOf(lines, key) === line && (key in held || !(key in book.marks)))
      known[key] = v;
  return line.fit(held, known);
}

/** Puts a list in the book, and remembers what is past the end of `own`, the list as it is here. */
function setList(
  book: SyncBook,
  line: SyncLine,
  key: string,
  item: SyncItem,
  own: Json = item.v,
  now?: number,
): void {
  const was = book.items[key]?.v;
  keepPutBack(book, line, key, was, item.v, now);
  book.items[key] = item;
  const ids =
    item.v === null ? [] : beyondEnd(book.beyond?.[key], was, item.v, own, line.holds?.(key));
  const { [key]: _, ...others } = book.beyond ?? {};
  if (ids.length > 0) book.beyond = { ...others, [key]: ids };
  else if (Object.keys(others).length > 0) book.beyond = others;
  else delete book.beyond;
}

function keepPutBack(
  book: SyncBook,
  line: SyncLine,
  key: string,
  had: Json | undefined,
  next: Json,
  now?: number,
): void {
  const back = putBackPastEnd(book.putBack?.[key], had, next, line.holds?.(key), now);
  const { [key]: _, ...others } = book.putBack ?? {};
  if (Object.keys(back).length > 0) book.putBack = { ...others, [key]: back };
  else if (Object.keys(others).length > 0) book.putBack = others;
  else delete book.putBack;
}

function setPart(book: SyncBook, key: string, on: boolean): void {
  const others = (book.part ?? []).filter((name) => name !== key);
  book.part = on ? [...others, key].sort() : others;
}

/** A list that is gone or forgotten is no part of anything. */
function trimPart(book: SyncBook): void {
  book.part = (book.part ?? []).filter((key) => (book.items[key]?.v ?? null) !== null);
}

/** Something past the end of what travels was taken off elsewhere and is still on the list here. */
function stillHolds(line: SyncLine, key: string, value: Json): boolean {
  if (!line.joins) return false;
  const holds = line.holds?.(key);
  return !!holds && [...takenOffList(value)].some((id) => holds.has(id));
}

/** A list as it is here now, with what was done to it since. */
const changedHere = (
  book: SyncBook,
  line: SyncLine,
  key: string,
  value: Json,
  at: number,
): SyncItem => ({
  at,
  v: changedList(
    book.items[key],
    value,
    at,
    line.holds?.(key),
    book.beyond?.[key],
    book.part?.includes(key) === true,
    book.putBack?.[key],
  ),
});

/** Takes what the store holds now as known, without calling it a change. */
function settle(book: SyncBook, lines: readonly SyncLine[], line: SyncLine): void {
  const held = heldBy(book, lines, line);
  if (!held) return;
  for (const key of Object.keys(book.marks))
    if (!(key in held) && ownerOf(lines, key) === line) delete book.marks[key];
  for (const [key, value] of Object.entries(held))
    if (ownerOf(lines, key) === line) book.marks[key] = markOf(line, value);
}

/** Both keys of a setting get what the store has now, with the time of the change: that of its
 * arrival would beat what was chosen elsewhere in between. */
function align(book: SyncBook, lines: readonly SyncLine[], keys: readonly string[]): void {
  for (const key of keys) {
    const line = ownerOf(lines, key);
    const other = twinOf(lines, key);
    const mine = book.items[key];
    if (!line || !other || !mine) continue;
    const at = Math.max(mine.at, book.items[other.key]?.at ?? 0);
    for (const side of [{ key, line }, other]) {
      if ((book.items[side.key]?.at ?? 0) >= at) continue;
      const held = side.line.read();
      if (!held) continue;
      const value = held[side.key];
      book.items[side.key] = { at, v: value ?? null };
      if (value === undefined) delete book.marks[side.key];
      else book.marks[side.key] = markOf(side.line, value);
    }
  }
}

function hand(
  book: SyncBook,
  lines: readonly SyncLine[],
  line: SyncLine,
  offered: Record<string, Json>,
  now: number,
  before: Record<string, Json> = offered,
) {
  if (Object.keys(offered).length === 0) return;
  // A setting whose other key has a newer value is not for the store.
  const changes = Object.fromEntries(
    Object.entries(offered).filter(([key]) => {
      const twin = twinOf(lines, key);
      return !twin || (book.items[twin.key]?.at ?? 0) <= (book.items[key]?.at ?? 0);
    }),
  );
  if (Object.keys(changes).length > 0) place(book, lines, line, changes, now, before);
}

/** Everything of this line that isn't taken off, also what couldn't be placed here. */
function agreedOf(book: SyncBook, lines: readonly SyncLine[], line: SyncLine) {
  const agreed: Record<string, Json> = {};
  for (const [key, { v }] of Object.entries(book.items))
    if (v !== null && ownerOf(lines, key) === line) agreed[key] = v;
  return agreed;
}

function place(
  book: SyncBook,
  lines: readonly SyncLine[],
  line: SyncLine,
  changes: Record<string, Json>,
  now: number,
  before: Record<string, Json>,
) {
  const at: Record<string, number> = {};
  for (const key of Object.keys(changes)) at[key] = Math.min(book.items[key]?.at ?? 0, now);
  if (line.joins && book.putBack)
    changes = Object.fromEntries(
      Object.entries(changes).map(([key, v]) => [key, withoutPutBack(v, book.putBack?.[key])]),
    );
  // One store that can't take a value must not keep the others from theirs.
  try {
    line.write(changes, at, before, line.fit && agreedOf(book, lines, line));
  } catch (error) {
    console.warn("[tv-link] a synced value could not be placed", line.key, error);
  }
  settle(book, lines, line);
  if (!line.grown && !line.joins) return;
  const held = line.read();
  // What the other side took off just now is no news of this device.
  if (line.joins)
    for (const key of Object.keys(changes))
      if (book.items[key]) setList(book, line, key, book.items[key], held?.[key]);
  for (const [key, value] of Object.entries(changes))
    passGrown(book, line, key, value, held?.[key], before[key], now);
}

/** The store holds more than it was given, and the others hear of that. */
function passGrown(
  book: SyncBook,
  line: SyncLine,
  key: string,
  value: Json,
  own: Json | undefined,
  before: Json | undefined,
  now: number,
): void {
  if (value === null || !own || !fits(key, own) || !line.grown?.(value, own)) return;
  const at = (book.items[key]?.at ?? now) + 1;
  if (!line.joins) book.items[key] = { at, v: own };
  else {
    const next = changedHere(book, line, key, own, at);
    if (hasRoom(before, value) && addsTitles(value, next.v)) setList(book, line, key, next, own);
  }
}

/**
 * True once each time the store of this line was gone or could not be read. For lines that know
 * what a person took off: what was here and has no note of that goes back, and nothing else.
 */
function wasLost(book: SyncBook, line: SyncLine, name: string): boolean {
  const at = lostAt(line.key, name);
  if (at <= (book.lost?.[line.key] ?? 0)) return false;
  book.lost = { ...book.lost, [line.key]: at };
  return true;
}

/**
 * A store that is gone or could not be read answers as if it were empty. That is "don't know",
 * never "all taken off": the line starts over, and what the book still holds is given back to it.
 * Returns what the book has no item for because it was still as it starts.
 */
function startOver(
  book: SyncBook,
  lines: readonly SyncLine[],
  line: SyncLine,
  held: Record<string, Json>,
): Record<string, Json> {
  const at = lostAt(line.key);
  if (at <= (book.lost?.[line.key] ?? 0)) return {};
  book.lost = { ...book.lost, [line.key]: at };
  for (const key of Object.keys(book.marks)) {
    if (ownerOf(lines, key) !== line || (line.load && key in held)) continue;
    delete book.marks[key];
    // Not in the book itself, so it has to come from the others again.
    if (line.load && book.items[key]?.v !== null) delete book.items[key];
  }
  if (line.load || !book.lines.includes(line.key)) return {};
  book.lines = book.lines.filter((key) => key !== line.key);
  return line.start === undefined || book.items[line.key] ? {} : { [line.key]: line.start };
}

/**
 * What reached a store just before the app closed keeps the time it came with. It would otherwise
 * look like a new choice made here, and beat a newer one. What did not reach it comes again.
 */
function finishPlacing(book: SyncBook, lines: readonly SyncLine[]): void {
  const { placing } = book;
  if (!placing) return;
  const waiting: NonNullable<SyncBook["placing"]> = {};
  for (const [key, { at, mark, h, v, whole }] of Object.entries(placing)) {
    const line = ownerOf(lines, key);
    const held = line && heldBy(book, lines, line);
    if (line && !held) waiting[key] = placing[key];
    const known = book.items[key]?.at ?? 0;
    if (!line || !held || (line.late ? known > at : known >= at)) continue;
    const value = held[key];
    if (line.joins && v !== undefined) {
      // Titles from past the end may have moved up, so the list here is not what was given.
      const before = book.items[key]?.v ?? null;
      const given = withoutPutBack(v, book.putBack?.[key]);
      if (value === undefined || !tookList(value, given, before, line.holds?.(key))) continue;
      setList(book, line, key, { at, v }, value);
      if (whole) setPart(book, key, false);
      book.marks[key] = markOf(line, value);
      passGrown(book, line, key, given, value, before, at);
      continue;
    }
    if (placedMark(line, value === undefined ? value : (line.load?.(key) ?? value)) !== mark) {
      const next = known === at && mark !== "" ? line.unplaced?.(key) : undefined;
      if (next === "wait") waiting[key] = placing[key];
      // Without its item the others give it once more. What it says isn't kept here.
      else if (next === "again") delete book.items[key];
      continue;
    }
    const item = value === undefined ? removal(at, h) : { at, v: line.load ? "" : value };
    if (line.joins) setList(book, line, key, item);
    else book.items[key] = item;
    if (value === undefined) delete book.marks[key];
    else book.marks[key] = markOf(line, held[key]);
  }
  if (Object.keys(waiting).length > 0) book.placing = waiting;
  else delete book.placing;
}

/** Notes what was changed in this app since the last look. */
export function look(book: SyncBook, lines: readonly SyncLine[], now: number): boolean {
  const before = JSON.stringify(book);
  findLost();
  finishPlacing(book, lines);
  // The older key of a setting goes first: a choice it sent before the newer one was known counts.
  const order = [...lines.filter((line) => !line.twin), ...lines.filter((line) => line.twin)];
  const handed: string[] = [];
  for (const line of order) {
    const held = heldBy(book, lines, line);
    if (!held) continue;
    const store = line.store?.();
    const lost = !!store && wasLost(book, line, store.name);
    const waiting = store ? {} : startOver(book, lines, line, held);
    const newest = groupMoment(book, lines, line);
    const named = (key: string) => (line.group ? line.group(key) : key);
    const heldBack = new Map<string, number>();
    for (const [key, { at }] of Object.entries(book.held ?? {}))
      if (ownerOf(lines, key) === line)
        heldBack.set(named(key), Math.max(heldBack.get(named(key)) ?? 0, at));
    /** When a change was made, or null when what the book holds is newer than it. */
    const moment = (key: string, made = now): number | null => {
      const last = book.items[key]?.at ?? 0;
      // One past a clock that runs ahead, or nothing chosen here would ever count.
      const over = heldBack.get(named(key)) ?? 0;
      const all = Math.max(line.group ? (newest.get(line.group(key)) ?? 0) : last, over);
      // Taken off since the backup: it comes back now, however old its place is.
      const back =
        !!line.group &&
        all > 0 &&
        !!removed &&
        Math.max(removed.get(line.group(key)) ?? 0, over) === all;
      const own = line.timed && !back ? line.when?.(key) : undefined;
      if (own === undefined || all > now) {
        const next = Math.max(Math.min(now, made), all + 1);
        if (line.group) newest.set(line.group(key), next);
        return next;
      }
      const at = Math.max(1, Math.min(now, own));
      // The others have to hear of it, also where a removal that was held back is known.
      return at > last ? Math.max(at, over + 1) : null;
    };
    /** The same for something that is in the store and wasn't at the last look. */
    const appeared = (key: string): number | null => {
      const last = Math.max(book.items[key]?.at ?? 0, heldBack.get(named(key)) ?? 0);
      const own = line.whenNew && restoredAt() <= looked ? line.when?.(key) : undefined;
      const at = Math.min(now, own ?? 0);
      return at > last ? at : moment(key);
    };
    const looked = book.cleared?.[line.key] ?? 0;
    const first = !book.lines.includes(line.key);
    if (first) book.lines.push(line.key);
    const restored = restoredAt() > looked;
    const emptied = Math.max(clearedAt(line.key), restoredAt());
    const onlyHere = emptied > looked;
    if (onlyHere) book.cleared = { ...book.cleared, [line.key]: emptied };
    const removed = restored ? groupMoment(book, lines, line, true) : null;
    line.back?.(Object.keys(held));
    // The same store had something in it before, so nobody emptied it: what it had goes back.
    const missing = (lost || !!store?.lost) && store?.name === book.kept?.[line.key] && !onlyHere;
    if (store && Object.keys(held).length > 0) book.kept = { ...book.kept, [line.key]: store.name };
    // Kept somewhere else than before, such as with another account: nobody did that to a title.
    const last = book.store?.[line.key];
    const moved = !!store && last !== undefined && last !== store.name;
    if (store) book.store = { ...book.store, [line.key]: store.name };
    /** What was here at the last look, to tell what a backup brought back from what it left. */
    const here = restored
      ? new Set(
          Object.keys(book.marks)
            .filter((key) => ownerOf(lines, key) === line)
            .map(named),
        )
      : null;
    // It gets back what the book has, which may be less than there was.
    if (line.joins && (lost || missing))
      for (const [key, { v }] of Object.entries(book.items))
        if (ownerOf(lines, key) === line && isCut(v)) setPart(book, key, true);
    const groups = new Set(line.group ? Object.keys(held).map(line.group) : []);
    for (const key of Object.keys(book.marks)) {
      if (key in held || ownerOf(lines, key) !== line) continue;
      delete book.marks[key];
      if (line.away?.(key)) continue;
      if (line.lacks?.(key)) {
        delete book.items[key];
        continue;
      }
      const byHand = line.takenOff?.(key) ?? null;
      // The next episode takes the place of the one before it.
      const replaced = !!line.group && groups.has(line.group(key));
      const elsewhere =
        byHand === null && !onlyHere && !restored && !missing && !moved
          ? line.takenElsewhere?.(key)
          : null;
      if (elsewhere) {
        const item = book.items[key];
        const { at, since } = elsewhere;
        // Put on again somewhere since the account last had it: then it was taken off before that.
        if (!item || item.at < Math.min(at, since)) book.items[key] = removal(at);
        else if (item.v !== null) waiting[key] = item.v;
        continue;
      }
      if (byHand === null && (onlyHere || (line.takenOff && !replaced))) {
        // A restore only adds, so this comes back here too. A key or a sign-in isn't in the book:
        // without its item the others give it again.
        const item = book.items[key];
        if (moved && item) book.left = { ...book.left, [key]: item.at };
        if ((restored || missing) && item && item.v !== null) {
          if (line.load) delete book.items[key];
          else waiting[key] = item.v;
        }
        continue;
      }
      const at = moment(key, byHand ?? now);
      const marked = byHand !== null && !replaced && SAYS_BY_HAND.includes(line.key);
      if (at !== null) book.items[key] = removal(at, marked ? 1 : 0);
      else if (book.items[key].v !== null) waiting[key] = book.items[key].v;
    }
    for (const [key, at] of Object.entries(line.gone?.() ?? {})) {
      const item = book.items[key];
      // Also when nothing is known of it any more: a device that has not heard would bring it back.
      if (key in held || (item && (item.v === null || at <= item.at))) continue;
      book.items[key] = removal(Math.min(at, now));
      delete waiting[key];
    }
    const again = line.again?.() ?? {};
    for (const [key, value] of Object.entries(held)) {
      if (!validKey(key) || ownerOf(lines, key) !== line || !fits(key, value)) continue;
      const mark = markOf(line, value);
      const was = book.marks[key];
      const item = book.items[key];
      if (was === mark) {
        const at = again[key] ?? 0;
        if (item && item.v !== null && at > item.at && at <= now) book.items[key] = { ...item, at };
        const holds = book.beyond?.[key] ? line.holds?.(key) : null;
        if (item && holds && book.beyond![key].some((id) => !holds.has(id))) {
          // What a store lost wasn't taken off by anyone.
          const next = lost || missing || moved || restored ? null : moment(key);
          if (next === null) setList(book, line, key, item, value);
          else setList(book, line, key, changedHere(book, line, key, value, next), value, now);
        } else if (line.joins && item && isCut(item.v) && !isCut(value)) {
          // All of it is here after all: nobody has to wait for more.
          const next =
            lost || missing || moved || restored || book.part?.includes(key) ? null : moment(key);
          const whole = next === null ? item : changedHere(book, line, key, value, next);
          if (!isCut(whole.v)) setList(book, line, key, whole, value, now);
          // Put back past the end: the part that travels is still the same then.
        } else if (line.joins && item && isCut(item.v)) {
          keepPutBack(book, line, key, undefined, item.v, now);
        }
        continue;
      }
      if (key in waiting) continue;
      const twin = item ? null : twinOf(lines, key);
      const chosen = twin ? book.items[twin.key]?.at : undefined;
      if (
        was === undefined &&
        !item &&
        chosen === undefined &&
        canonical(value) === canonical(line.start ?? null)
      )
        continue;
      // Passed on until now by a version that had no place for it.
      if (first && item) continue;
      const returned = !!here && !first && !here.has(named(key));
      if (returned && line.timed) {
        // A later place of the same title is known, and nobody took that off: it goes on there.
        const rival = rivalOf(book, lines, line, key);
        const at = rival ? book.items[rival].at : 0;
        const over = line.group ? (removed?.get(line.group(key)) ?? 0) : 0;
        const later = rival && at >= over && at > (line.when?.(key) ?? 0) ? rival : undefined;
        book.back = { ...book.back, [later ?? key]: now };
        if (later) {
          waiting[later] = book.items[later].v;
          continue;
        }
      }
      const restoredAgain = returned && !line.timed && !!item;
      // Placed a while after it came, like an addon that had to be installed first.
      if (
        (was === undefined || line.late) &&
        item &&
        !restoredAgain &&
        !line.load &&
        canonical(line.joins ? withoutLog(item.v) : item.v) === canonical(value)
      ) {
        book.marks[key] = mark;
        continue;
      }
      book.marks[key] = mark;
      // What was there before the first sync is older than anything anyone changed since.
      const made = (moved && book.left?.[key]) || (line.when?.(key) ?? chosen ?? 1);
      const old = Math.max(1, Math.min(now, made));
      const at =
        first || (moved && !item)
          ? old
          : moved && was === undefined && !restored
            ? old > item.at
              ? old
              : null
            : was === undefined
              ? appeared(key)
              : moment(key);
      if (at !== null && line.joins)
        setList(book, line, key, changedHere(book, line, key, value, at), value, now);
      else if (at !== null) book.items[key] = { at, v: value };
      else waiting[key] = item.v;
    }
    if (line.stillOn)
      for (const key of Object.keys(held)) {
        const item = book.items[key];
        const at = line.stillOn(key);
        if (at !== null && item && item.v !== null && !(key in waiting) && at > item.at)
          book.items[key] = { ...item, at };
      }
    if (moved && book.left)
      book.left = Object.fromEntries(
        Object.entries(book.left).filter(([key]) => !(key in held) && key in book.items),
      );
    // Secret and large values aren't in the book, so there is nothing to offer again.
    if ((first || line.retry) && !line.load)
      for (const [key, item] of Object.entries(book.items)) {
        if (key in book.marks || ownerOf(lines, key) !== line) continue;
        if (item.v !== null || (first && key in held)) waiting[key] = item.v;
      }
    if (line.joins)
      for (const [key, value] of Object.entries(waiting))
        if (isCut(value)) setPart(book, key, true);
    hand(book, lines, line, waiting, now);
    handed.push(...Object.keys(waiting));
  }
  align(book, lines, handed);
  // What was just given back can be lost again before the next look.
  if (handed.length > 0) findLost();
  trimPart(book);
  return JSON.stringify(book) !== before;
}

function trim(book: SyncBook, now: number): void {
  for (const [key, item] of Object.entries(book.items))
    if (item.v === null && now - item.at > REMOVALS_KEPT_MS) delete book.items[key];
  if (book.back) {
    const back = Object.entries(book.back).filter(
      ([key, at]) => (book.items[key]?.v ?? null) !== null && now - at <= REMOVALS_KEPT_MS,
    );
    if (back.length > 0) book.back = Object.fromEntries(back);
    else delete book.back;
  }
  const over = Object.keys(book.items).length - MAX_ITEMS;
  if (over <= 0) return;
  const weight = (key: string): number =>
    book.items[key].v === null ? 0 : key in book.marks ? 2 : 1;
  for (const key of Object.keys(book.items)
    .sort((a, b) => weight(a) - weight(b) || book.items[a].at - book.items[b].at)
    .slice(0, over))
    delete book.items[key];
}

/** These are with `peer` now, and it is certain that they got there. */
export function noteKnown(
  book: SyncBook,
  lines: readonly SyncLine[],
  peer: string,
  items: SyncItems,
): boolean {
  let changed = false;
  for (const [key, item] of Object.entries(items)) {
    if (!ownerOf(lines, key)?.joins) continue;
    const { [key]: was, ...others } = book.known?.[peer] ?? {};
    if (!was && item.v === null) continue;
    // Another device answers for itself, GitHub only for whoever wrote to it last.
    const next = peer === "cloud" ? knownOnGitHub(was, item) : knownList(item);
    // The same moment says the same list, unless two devices chose it at once.
    if (item.v !== null && was?.at === item.at && JSON.stringify(was) === JSON.stringify(next))
      continue;
    const lists = item.v === null ? others : { ...others, [key]: next };
    book.known = { ...book.known, [peer]: lists };
    changed = true;
  }
  return changed;
}

/**
 * Takes in what is newer than what is held, and hands it to the stores. `save` keeps the book
 * just before that, `today` is the time by which removals grow old, `from` is who has it like this.
 */
export function merge(
  book: SyncBook,
  lines: readonly SyncLine[],
  incoming: SyncItems,
  now: number,
  save?: (book: SyncBook) => void,
  today = now,
  from?: string,
): string[] {
  const old = save ? { ...book.items } : {};
  const taken = new Map<SyncLine, Record<string, Json>>();
  const keys: string[] = [];
  const before: Record<string, Json> = {};
  const waits = holdBatches(book, incoming, now);
  let places: ReturnType<typeof groupsOf> | undefined;
  /** What the other side has. Not in the book as it is saved before the stores have it. */
  const theirs: SyncItems = {};
  /** Lists that are whole here as soon as their store has them. */
  const whole = new Set<string>();
  for (const [key, sent] of Object.entries(incoming)) {
    let item = sent;
    const held = book.items[key];
    // The same removal, now from someone who knows that a person made it.
    if (held?.v === null && held.at === item.at && item.v === null && item.h) held.h = 1;
    const line = ownerOf(lines, key);
    if (line?.joins) {
      theirs[key] = sent;
      const both = joinedList(
        from === undefined ? undefined : book.known?.[from]?.[key],
        held,
        sent,
        (a, b) => canonical(a) === canonical(b),
      );
      const part = book.part?.includes(key) === true;
      const had = from === undefined ? undefined : book.known?.[from]?.[key]?.ids;
      const next = listIsPart(part, line.holds?.(key), held, sent, had);
      // Without anything new for this device, it can only turn out to be whole.
      if (next !== part && (both || part)) {
        setPart(book, key, next);
        if (part) whole.add(key);
      }
      if (!both) continue;
      item = both;
    } else if (held && held.at >= item.at) continue;
    if (isBig(key) && !line) continue;
    if (item.v === null && outlives(book, lines, line, key, item.at, now, incoming)) continue;
    if (waits.has(key)) continue;
    before[key] = held?.v ?? null;
    const next =
      item.v === null ? removal(item.at, item.h) : { at: item.at, v: line?.load ? "" : item.v };
    if (line?.joins) setList(book, line, key, next);
    else book.items[key] = next;
    keys.push(key);
    line?.heard?.(key, item.v, item.at);
    // Taken off here since, by a browser on the same Pier Server that closed before it could tell
    // anyone. As if it had been here: the next look finds it gone, with that note.
    // Not at the same time: that is the next episode, sent apart from the one it replaces.
    if (line && !line.load && item.v !== null && (line.takenOff?.(key) ?? 0) > item.at) {
      book.marks[key] = markOf(line, item.v);
      continue;
    }
    // Another episode was played here after this one.
    if (line?.timed && line.group && item.v !== null) {
      places ??= groupsOf(book, lines);
      for (const name of places.get(line)?.get(line.group(key)) ?? [])
        if (name !== key) playedSince(book, line, name, item.at, now);
    }
    // The store already holds this; writing it again would only wake up whoever listens. Played
    // later over there, it has to get that time, or an older episode takes its place.
    if (
      line &&
      !line.load &&
      item.v !== null &&
      book.marks[key] === markOf(line, item.v) &&
      !(line.timed && (line.when?.(key) ?? 0) < Math.min(now, item.at)) &&
      !stillHolds(line, key, withoutPutBack(item.v, book.putBack?.[key]))
    )
      continue;
    if (line) taken.set(line, { ...taken.get(line), [key]: item.v });
  }
  for (const line of lines) {
    const own = keys.filter((key) => ownerOf(lines, key) === line);
    if (!line.group || own.length === 0) continue;
    for (const key of cover(book, lines, line, new Set(own), now)) {
      before[key] ??= null;
      taken.set(line, { ...taken.get(line), [key]: null });
    }
  }
  if (save && taken.size > 0) {
    const placing: SyncBook["placing"] = { ...book.placing };
    const items = { ...book.items };
    for (const [line, changes] of taken)
      for (const [key, value] of Object.entries(changes)) {
        const { at, h } = items[key];
        placing[key] = {
          at,
          mark: placedMark(line, value),
          ...(h && { h }),
          ...(line.joins && value !== null && { v: value }),
          ...(whole.has(key) && { whole: true as const }),
        };
        if (old[key]) items[key] = old[key];
        else delete items[key];
      }
    const late = [...whole].filter((key) => key in placing && !book.part?.includes(key));
    save({ ...book, items, placing, part: [...(book.part ?? []), ...late].sort() });
  }
  if (from !== undefined) noteKnown(book, lines, from, theirs);
  for (const [line, changes] of taken) {
    hand(book, lines, line, changes, now, before);
    if (line.late)
      for (const [key, value] of Object.entries(changes)) {
        const { at, h } = book.items[key];
        const mark = placedMark(line, value);
        book.placing = { ...book.placing, [key]: { at, mark, ...(h && { h }) } };
      }
    const store = line.store?.();
    if (store && book.store?.[line.key] === store.name && Object.keys(line.read() ?? {}).length > 0)
      book.kept = { ...book.kept, [line.key]: store.name };
  }
  // A store that was only made now can be lost before the next look, which has to know of it.
  if (taken.size > 0) findLost();
  // Only now, when both names of a setting that came together have been written.
  align(book, lines, keys);
  trim(book, today);
  trimHeld(book, now, REMOVALS_KEPT_MS);
  trimPart(book);
  return keys;
}

type Reply = {
  v: 1;
  items: SyncItems;
  want: string[];
  more: boolean;
  stremio: boolean;
  /** This side has things of its own it was not allowed to give. */
  closed?: boolean;
};

/** Everything newer here than what the other side has, as far as it fits. */
export function pick(
  book: SyncBook,
  lines: readonly SyncLine[],
  theirs: Record<string, number>,
  allowed: (key: string) => boolean,
): { items: SyncItems; more: boolean } {
  const items: SyncItems = {};
  let size = 0;
  let more = false;
  const keys = Object.keys(book.items)
    .filter((key) => allowed(key) && book.items[key].at > (theirs[key] ?? 0))
    .sort((a, b) => Number(isBig(a)) - Number(isBig(b)));
  for (const key of keys) {
    const { at, v, h } = book.items[key];
    const line = ownerOf(lines, key);
    const value = v !== null && line?.load ? line.load(key) : v;
    if (value === undefined) continue;
    const length = bytes(key) + bytes(JSON.stringify(value)) + 40;
    if (size > 0 && size + length > ANSWER_MAX) {
      more = true;
      break;
    }
    items[key] = value === null ? removal(at, h) : { at, v: value };
    size += length;
  }
  return { items, more };
}

export type SyncHost = {
  book: SyncBook;
  lines: readonly SyncLine[];
  save: (book: SyncBook) => void;
  /** Keys and channel lists: what is unknown is dropped, and the first exchange replaces nothing. */
  secret?: boolean;
  /** The first sealed exchange with this phone. */
  first?: boolean;
  /** False when nothing may be given out, only taken in. */
  gives?: boolean;
  /** Which phone this is. */
  peer?: string;
  /** Signed in to Stremio here, which then carries progress and the watchlist itself. */
  stremio: boolean;
};

/** Answers one request of a paired phone. */
export function syncAnswer(
  host: SyncHost,
  body: Record<string, unknown>,
  now: number,
  today = knownTime(now),
): LinkAnswer {
  if (body.v !== 1 || !body.items || typeof body.items !== "object" || Array.isArray(body.items))
    return refuse(400, "invalid");
  if (Object.keys(body.items).length > MAX_ITEMS) return refuse(400, "too-many");
  const only = Array.isArray(body.only)
    ? body.only.filter((part): part is string => typeof part === "string").slice(0, 50)
    : null;
  const carried = host.stremio && body.stremio === true;
  const allowed = (key: string): boolean =>
    (!only || starts(key, only)) && !(carried && starts(key, STREMIO_CARRIES));

  const seen = new Set(host.book.lines);
  look(host.book, host.lines, now);
  const sent = readItems(body.items);
  const theirs: Record<string, number> = {};
  for (const [key, item] of Object.entries(sent)) theirs[key] = item.at;
  const want: string[] = [];
  if (body.have && typeof body.have === "object" && !Array.isArray(body.have))
    for (const [key, at] of Object.entries(body.have).slice(0, MAX_ITEMS)) {
      if (typeof at !== "number" || !Number.isFinite(at) || !validKey(key)) continue;
      if (!(key in sent)) theirs[key] = heardAt(at);
      const newer = theirs[key] > (host.book.items[key]?.at ?? 0);
      if (newer && allowed(key) && !(key in sent) && (!isBig(key) || ownerOf(host.lines, key)))
        want.push(key);
    }
  const incoming = Object.fromEntries(Object.entries(sent).filter(([key]) => allowed(key)));
  if (host.secret)
    for (const [key, item] of Object.entries(incoming)) {
      const line = ownerOf(host.lines, key);
      if (!line) delete incoming[key];
      // Both sides had their own before they met. Each keeps it until someone changes one.
      else if ((host.first || !seen.has(line.key)) && key in host.book.marks) {
        const own = host.book.items[key];
        if (own) own.at = Math.max(own.at, item.at);
        delete incoming[key];
      }
    }
  if (host.peer !== undefined) {
    const same = Object.entries(theirs).filter(
      ([key, at]) => !(key in sent) && host.book.items[key]?.at === at,
    );
    const items = Object.fromEntries(same.map(([key]) => [key, host.book.items[key]]));
    noteKnown(host.book, host.lines, host.peer, items);
  }
  merge(host.book, host.lines, incoming, now, host.save, today, host.peer);
  host.save(host.book);
  const reply: Reply = {
    v: 1,
    ...(host.gives === false
      ? { items: {}, more: false, closed: true }
      : pick(host.book, host.lines, theirs, allowed)),
    want,
    stremio: host.stremio,
  };
  return answer(reply);
}
