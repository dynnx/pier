import type { Json, SyncItem } from "./sync";

// When titles came onto an own list and went, kept inside the list's value as `log`. Two devices
// that changed the same list then keep what was done on both. The same rules as LinkLog, LinkKnown
// and LinkClaims in apple/Shared/Remote/LinkSync.swift: change both together, or two devices could
// pass a list back and forth for ever. Older versions don't look at the log and pass it on as it
// is; when one of them changes the list, it goes out without.

/** As many titles of one list are sent as every app takes. */
export const LIST_MAX = 500;
/** A list of this size may have been shortened to make room for its log. */
const NEARLY_FULL = 44 * 1024;
const LOG_ROOM = 12 * 1024;
/** Left free in a list for its own name and for an app that writes a value out longer. */
export const LIST_SPARE = 2 * 1024;
const VALUE_MAX = 64 * 1024;
const LATEST = 4_503_599_627_370_496;

type Bag = { [key: string]: Json };
type Row = { id: string; row: Bag };
type Moments = Map<string, number>;

const isBag = (value: Json | undefined): value is Bag =>
  !!value && typeof value === "object" && !Array.isArray(value);
const bag = (value: Json | undefined): Bag => (isBag(value) ? value : {});
const bytes = (text: string): number => new TextEncoder().encode(text).length;
export const jsonBytes = (value: Json): number => bytes(JSON.stringify(value));

/** The order Swift puts texts in. */
function compareText(a: string, b: string): number {
  const x = [...a.normalize("NFC")];
  const y = [...b.normalize("NFC")];
  for (let i = 0; i < x.length && i < y.length; i++)
    if (x[i] !== y[i]) return x[i].codePointAt(0)! - y[i].codePointAt(0)!;
  return x.length - y.length;
}

function lastIndex(ids: string[], matches: (id: string) => boolean): number {
  for (let i = ids.length - 1; i >= 0; i--) if (matches(ids[i])) return i;
  return -1;
}

const isList = (value: Json | undefined): value is Bag =>
  isBag(value) && Array.isArray(value.items);

function rowsOf(value: Json): Row[] {
  const { items } = bag(value);
  if (!Array.isArray(items)) return [];
  return items.flatMap((row) =>
    isBag(row) && typeof row.id === "string" ? [{ id: row.id, row }] : [],
  );
}
const idsOf = (value: Json): string[] => rowsOf(value).map(({ id }) => id);

/** Its sender had more than what it says. */
export function isCut(value: Json): boolean {
  const { items, more } = bag(value);
  return more === true || (Array.isArray(items) && items.length >= LIST_MAX);
}

const isLarge = (value: Json): boolean =>
  idsOf(value).length > LIST_MAX - 50 || jsonBytes(value) > NEARLY_FULL;

/**
 * For a book from before it was noted which lists may be only a part here (`listIsPart`). A 1.6.0
 * says nothing about it when it changes a part.
 */
export const maybePart = (value: Json): boolean =>
  isList(value) && (isCut(value) || isLarge(value));

/**
 * Whether the list here may be only a part of what the others have, once `sent` is taken in.
 * `was`: whether it was so until now. `held`: the titles that are on it here. `had`: how the
 * sender last had it. The same rule as in LinkSync.swift.
 */
export function listIsPart(
  was: boolean,
  held: Set<string> | null | undefined,
  mine: SyncItem | undefined,
  sent: SyncItem,
  had: readonly string[] = [],
): boolean {
  if (!isList(sent.v) || isCut(sent.v) === was) return was;
  const own = mine && mine.v !== null ? idsOf(mine.v) : null;
  const rows = idsOf(sent.v);
  const log = readLog(sent.v);
  if (was) {
    // Whole, but does the sender know of everything that is here?
    const known = new Set([...rows, ...(log?.off.keys() ?? []), ...had]);
    const older = sent.at < (mine?.at ?? 0);
    return older || (own ?? []).some((id) => !known.has(id)) || (!log && isLarge(sent.v));
  }
  if (!own) return true;
  const here = held ?? new Set(own);
  const off = takenOffList(mine!.v);
  const fresh = rows.filter((id) => !here.has(id) && !off.has(id));
  if (fresh.length === 0) return false;
  // What was touched lately is packed first. Where one that wasn't still fitted, all that was
  // left out is untouched as well, so whoever has it whole has those.
  return !log || fresh.some((id) => !log.on.has(id)) || rows.every((id) => log.on.has(id));
}

/** A list has room again: titles that were in `before` were taken off it. */
export function hasRoom(before: Json | undefined, value: Json): boolean {
  if (!isCut(value)) return true;
  const was = idsOf(before ?? null);
  const off = takenOffList(value);
  return idsOf(value).length < was.length && was.some((id) => off.has(id));
}

/** `next` has titles that `value` lacks. Its log may take the room they would need. */
export function addsTitles(value: Json, next: Json): boolean {
  const there = new Set(idsOf(value));
  return idsOf(next).some((id) => !there.has(id));
}

/**
 * What was on `before` and isn't on `value` any more, when that says it was taken off. A list that
 * was cut leaves out more than that. An older version sends all of a list, but may have got only the
 * first of it itself: then the last ones say nothing.
 */
export function goneFrom(before: Json, value: Json): Set<string> {
  const ids = idsOf(value);
  const whole = bag(value).more !== true && ids.length > LIST_MAX;
  if (isCut(value) && !whole) return new Set();
  const here = new Set(ids);
  const had = idsOf(before);
  const end = had.length > LIST_MAX ? lastIndex(had, (id) => here.has(id)) + 1 : had.length;
  return new Set(had.slice(0, end).filter((id) => !here.has(id)));
}

/** The list as an older version sees it, without what was done to it. */
export function withoutLog(value: Json): Json {
  if (!isBag(value) || !("log" in value)) return value;
  const { log: _, ...rest } = value;
  return rest;
}

/**
 * Whether the store already has the list it was given, told from `own`, the part of it that travels,
 * and `holds`, all titles on it. `before`: the list until then. What a title is called and its
 * picture stay as they were here, so they say nothing.
 */
export function tookList(
  own: Json,
  given: Json,
  before: Json,
  holds: Set<string> | null | undefined,
): boolean {
  if (bag(own).name !== bag(given).name) return false;
  const ids = idsOf(given);
  const first = idsOf(own);
  const here = holds ?? new Set(first);
  const there = new Set(ids);
  const gone = [...takenOffList(given), ...(isCut(given) ? [] : idsOf(before))];
  return (
    ids.every((id, n) => here.has(id) && (n >= first.length || first[n] === id)) &&
    !gone.some((id) => !there.has(id) && here.has(id))
  );
}

/**
 * Titles the others have that are on the list here, but past the end of `next`, or of `own`, the
 * part of it that this device would send: not everyone gets as many titles into a list. When one of
 * them is taken off, the others have to hear of it although what travels is the same.
 */
export function beyondEnd(
  beyond: readonly string[] | undefined,
  was: Json | undefined,
  next: Json,
  own: Json,
  holds: Set<string> | null | undefined,
): string[] {
  // In both, its going shows by itself.
  const sent = new Set(idsOf(own));
  const here = new Set(idsOf(next).filter((id) => sent.has(id)));
  const off = takenOffList(next);
  return [...new Set([...(beyond ?? []), ...idsOf(was ?? null), ...idsOf(next)])]
    .filter((id) => !here.has(id) && !off.has(id) && holds?.has(id) === true)
    .sort();
}

/**
 * When titles past the end of a list were put on it, by title. What travels has no word of them, so
 * that they were taken off before would count. One that is here although the list says it was taken
 * off was put back since. `had`: the list until now. `now`: only after a look, when the store and
 * the book agree on what was taken off.
 */
export function putBackPastEnd(
  back: Readonly<Record<string, number>> | undefined,
  had: Json | undefined,
  next: Json,
  holds: Set<string> | null | undefined,
  now?: number,
): Record<string, number> {
  if (!isList(next)) return {};
  const out = new Map(Object.entries(back ?? {}));
  for (const [id, at] of readLog(had ?? null)?.on ?? [])
    out.set(id, Math.max(at, out.get(id) ?? 0));
  if (now !== undefined && holds)
    for (const [id, at] of readLog(next)?.off ?? [])
      if (holds.has(id) && (out.get(id) ?? 0) < at) out.set(id, Math.max(now, at + 1));
  const here = new Set(idsOf(next));
  return Object.fromEntries([...out].filter(([id]) => !here.has(id) && holds?.has(id) !== false));
}

/** A list for the store here: what was put back past its end since it was taken off stays. */
export function withoutPutBack(
  value: Json,
  back: Readonly<Record<string, number>> | undefined,
): Json {
  const log = back && readLog(value);
  if (!log) return value;
  for (const [id, at] of log.off) if ((back[id] ?? -1) >= at) log.off.delete(id);
  return { ...bag(value), log: writeLog(log) };
}

type Log = {
  /** Everything not named below was so at this time. */
  since: number;
  /** Titles that are on the list, and titles that aren't, with the moment they came or went. */
  on: Moments;
  off: Moments;
  named?: number;
  /**
   * Titles that came back because a version without a log left them out and may just not have
   * heard of them (BUG 843). When one does the same again, it did take them off.
   */
  again: Set<string>;
};

const newLog = (since: number): Log => ({
  since,
  on: new Map(),
  off: new Map(),
  again: new Set(),
});

function readLog(list: Json): Log | null {
  const raw = bag(list).log;
  if (!isBag(raw) || typeof raw.since !== "number" || !(raw.since >= 0)) return null;
  const since = Math.min(Math.floor(raw.since), LATEST);
  const here = new Set(idsOf(list));
  // By moment, since many titles often come or go at once.
  const read = (rows: Json | undefined, isOn: boolean): Moments => {
    const out: Moments = new Map();
    for (const [text, ids] of Object.entries(bag(rows))) {
      const at = Math.floor(Number(text));
      if (!(at > since) || at > LATEST || !Array.isArray(ids)) continue;
      for (const id of ids)
        if (typeof id === "string" && here.has(id) === isOn)
          out.set(id, Math.max(out.get(id) ?? 0, at));
    }
    return out;
  };
  const again = Array.isArray(raw.again) ? raw.again : [];
  const log: Log = {
    since,
    on: read(raw.on, true),
    off: read(raw.off, false),
    again: new Set(again.filter((id): id is string => typeof id === "string" && here.has(id))),
  };
  const named = typeof raw.named === "number" ? Math.floor(raw.named) : 0;
  if (named > since && named <= LATEST) log.named = named;
  return log;
}

function writeLog({ since, on, off, named, again }: Log): Bag {
  const write = (rows: Moments): Bag => {
    const out: { [at: string]: string[] } = {};
    for (const [id, at] of rows) (out[String(at)] ??= []).push(id);
    for (const ids of Object.values(out)) ids.sort(compareText);
    return out;
  };
  return {
    since,
    on: write(on),
    off: write(off),
    ...(named !== undefined && { named }),
    ...(again.size > 0 && { again: [...again].sort(compareText).slice(0, 100) }),
  };
}

/** The oldest go when it gets too long: how the list was at that moment then counts as a whole. */
function shorten(log: Log): Log {
  let size = 0;
  let seen: number | undefined;
  for (const [id, at] of [...log.on, ...log.off].sort((a, b) => b[1] - a[1])) {
    size += bytes(id) + 3 + (at === seen ? 0 : 20);
    seen = at;
    if (size <= LOG_ROOM) continue;
    const later = (rows: Moments): Moments => new Map([...rows].filter(([, when]) => when > at));
    const out: Log = { ...log, since: at, on: later(log.on), off: later(log.off) };
    delete out.named;
    if (log.named !== undefined && log.named > at) out.named = log.named;
    return out;
  }
  return log;
}

/** What was taken off a list, as far as it is still known. */
export const takenOffList = (value: Json): Set<string> => new Set(readLog(value)?.off.keys());

/** How somebody else had a list: enough to tell what was put on it or taken off since. */
export type KnownList = {
  at: number;
  ids: string[];
  name?: string;
  cut?: true;
  /** What was put on it since a version without a log last sent it, which may not have seen these. */
  unseen?: string[];
};

export function knownList({ at, v }: SyncItem): KnownList {
  const { name } = bag(v);
  return {
    at,
    ids: [...new Set(idsOf(v))].sort(),
    ...(typeof name === "string" && { name }),
    ...(isCut(v) && { cut: true as const }),
  };
}

/** How a list is on GitHub now. It may be newer than what an older version there has seen. */
export function knownOnGitHub(was: KnownList | undefined, item: SyncItem): KnownList {
  const known = knownList(item);
  const log = readLog(item.v);
  if (!log) return known;
  const before = new Set(was?.ids);
  const earlier = new Set(was?.unseen);
  const unseen = known.ids.filter((id) =>
    was ? earlier.has(id) || !before.has(id) : log.on.has(id),
  );
  return unseen.length > 0 ? { ...known, unseen } : known;
}

/**
 * Nothing else was done to this list than taking titles off, all of them put on lately: whoever
 * did that had the list as it is on the other side.
 */
function onlyFewer(known: KnownList, value: Json, otherSide: Json): boolean {
  const ids = idsOf(value);
  const here = new Set(ids);
  const unseen = new Set(known.unseen);
  const before = new Set(known.ids);
  return (
    bag(value).name === known.name &&
    ids.every((id) => before.has(id)) &&
    known.ids.every((id) => here.has(id) || unseen.has(id)) &&
    sameOrder(
      idsOf(otherSide).filter((id) => here.has(id)),
      ids,
    )
  );
}
const sameOrder = (a: string[], b: string[]): boolean => a.join("|") === b.join("|");

export function readKnown(raw: unknown): Record<string, Record<string, KnownList>> {
  const out: Record<string, Record<string, KnownList>> = {};
  for (const [peer, lists] of Object.entries(bag(raw as Json))) {
    for (const [key, list] of Object.entries(bag(lists))) {
      const { at, ids, name, cut, unseen } = bag(list);
      if (typeof at !== "number" || !Array.isArray(ids)) continue;
      (out[peer] ??= {})[key] = {
        at,
        ids: ids.filter((id): id is string => typeof id === "string"),
        ...(typeof name === "string" && { name }),
        ...(cut === true && { cut }),
        ...(Array.isArray(unseen) && {
          unseen: unseen.filter((id): id is string => typeof id === "string"),
        }),
      };
    }
  }
  return out;
}

type Claims = {
  ids: Set<string>;
  off: Set<string>;
  /** Not on its list, but it may not have heard of them. */
  spared: Set<string>;
  /** When it got its name; absent when this side doesn't know better. */
  named?: number;
  title: (id: string) => { at: number; isOn: boolean } | null;
};

/** What one side says about a list's titles. */
function claimsOf(
  side: SyncItem,
  own: Log | null,
  other: Log | null,
  { at: otherAt, v: otherSide }: SyncItem,
  known: KnownList | undefined,
): Claims {
  const ids = new Set(idsOf(side.v));
  const cut = isCut(side.v);
  const log = own ?? newLog(side.at);
  let named: number | undefined = log.named ?? log.since;
  let off = new Set(log.off.keys());
  const spared = new Set<string>();
  /** Without a log of its own: how it was before, and when it was changed. */
  let base: { ids: Set<string>; cut: boolean } | null = null;
  if (!own) {
    const { name } = bag(side.v);
    if (known) {
      base = { ids: new Set(known.ids), cut: known.cut === true };
      if (name === known.name) named = undefined;
    } else if (other && side.at > other.since) {
      // Never met before: it started from what the other had before anything was noted.
      const start = idsOf(otherSide).filter((id) => !other.on.has(id));
      base = { ids: new Set([...start, ...other.off.keys()]), cut: isCut(otherSide) };
      if (other.named !== undefined || name === bag(otherSide).name) named = undefined;
    }
    if (base && !base.cut && !cut) off = new Set([...base.ids].filter((id) => !ids.has(id)));
    // Changed there before it heard of these: nobody took them off. It looks the same when somebody
    // took one of them off there, and when something else was put on and taken off again (BUG 843).
    // So they come back once. Left out once more, with nothing else changed, they were taken off.
    // Once more is later than when they came back: when the app closes halfway, it takes the very
    // same list in a second time.
    const only = !!known?.unseen && onlyFewer(known, side.v, otherSide);
    const back = side.at > otherAt ? other?.again : undefined;
    for (const id of known?.unseen ?? []) {
      if (!off.has(id) || (only && back?.has(id))) continue;
      off.delete(id);
      if (only) spared.add(id);
    }
    if (off.size > 0 && isLarge(side.v)) forgiveEnd(off, ids, other, otherSide);
  }
  // Titles this side may never have heard of: the other device last didn't have them, a version
  // without a log may have written over them, or the two never met and one of them noted that it
  // put them on.
  const had = new Set(known?.ids);
  const unseen = new Set(known?.unseen);
  const isNews = (id: string): boolean =>
    known ? unseen.has(id) || (!known.cut && !had.has(id)) : other?.on.has(id) === true;
  return {
    ids,
    off,
    spared,
    named,
    title: (id) => {
      if (base) {
        if (ids.has(id)) return { at: base.ids.has(id) ? 0 : side.at, isOn: true };
        return off.has(id) ? { at: side.at, isOn: false } : null;
      }
      if (ids.has(id)) return { at: log.on.get(id) ?? log.since, isOn: true };
      const gone = log.off.get(id);
      if (gone !== undefined) return { at: gone, isOn: false };
      // Nobody says it was taken off. The log may have started later than it was put on, from the
      // list of a version without one (BUG 902).
      return cut || isNews(id) ? null : { at: log.since, isOn: false };
    },
  };
}

/**
 * An older version's list so long that it may only have got the first titles, from a list this
 * device hasn't seen: then the last ones say nothing.
 */
function forgiveEnd(off: Set<string>, ids: Set<string>, other: Log | null, otherSide: Json): void {
  const rows = idsOf(otherSide);
  const old = (id: string): boolean => !other?.on.has(id);
  if (isCut(otherSide)) {
    const there = new Set(rows);
    for (const id of off) if (!there.has(id)) off.delete(id);
  }
  const end = lastIndex(rows, (id) => ids.has(id) && old(id));
  for (const id of rows.slice(end + 1)) if (old(id)) off.delete(id);
}

/**
 * A list that was changed here, with the moment of what was put on it and taken off. `holds`: the
 * titles that are on it here, also those that don't travel. `beyond`: see `beyondEnd`. `part`: see
 * `listIsPart`. `back`: see `putBackPastEnd`.
 */
export function changedList(
  item: SyncItem | undefined,
  value: Json,
  at: number,
  holds?: Set<string> | null,
  beyond: readonly string[] = [],
  part = false,
  back: Readonly<Record<string, number>> = {},
): Json {
  if (!item || !isList(item.v) || !isList(value)) return value;
  const log = readLog(item.v) ?? newLog(item.at);
  const before = idsOf(item.v);
  const ids = idsOf(value);
  const here = new Set(ids);
  const old = new Set(before);
  const moment = (last: number | undefined): number => Math.max(at, (last ?? log.since) + 1);
  // From a list that is cut off, some may only have moved past the end.
  const end = isCut(value) && !holds ? lastIndex(before, (id) => here.has(id)) + 1 : before.length;
  // An older version sends all of a list, and a device may have taken only the first of it. Whatever
  // it does have past there is in `beyond` (BUG 956).
  for (const id of before.slice(0, Math.min(end, LIST_MAX))) {
    if (here.has(id) || holds?.has(id)) continue;
    log.off.set(id, moment(log.on.get(id)));
    log.on.delete(id);
  }
  for (const id of holds ? beyond : [])
    if (!here.has(id) && !holds!.has(id) && !log.off.has(id)) log.off.set(id, moment(undefined));
  // And there the last ones may only have moved up from beyond it.
  const known = isCut(item.v) ? lastIndex(ids, (id) => old.has(id)) + 1 : ids.length;
  // A part that had room left has nothing past its end: what is new at the end was put on here.
  // Told so, it still travels when the list was filled up again meanwhile (BUG 718).
  const hadRoom = part && known < ids.length && fitsOneMore(item.v, rowsOf(value).at(-1)!.row);
  for (const id of ids) {
    const put = back[id];
    if (old.has(id) || put === undefined || put <= log.since || put < (log.off.get(id) ?? 0))
      continue;
    log.on.set(id, put);
    log.off.delete(id);
  }
  // One that was past the end was here all along, unless it was taken off and put back.
  const past = new Set(beyond);
  ids.forEach((id, n) => {
    if (old.has(id) || log.on.has(id)) return;
    if (!log.off.has(id) && ((n >= known && !hadRoom) || past.has(id))) return;
    log.on.set(id, moment(log.off.get(id)));
    log.off.delete(id);
  });
  if (value.name !== item.v.name) log.named = moment(log.named);
  return packed(
    value,
    rowsOf(value).map(({ row }) => row),
    log,
    // What was left out of the list this one came from may be unknown here. Sent as whole, it
    // would take those titles off the device that has them.
    // A 1.6.0 leaves out that it was cut, so `part` counts by itself.
    part || isCut(value) || (isCut(item.v) && (!holds || [...holds].some((id) => !here.has(id)))),
  );
}

/** Nothing was left out of this list for want of room, and `row` would still go along. */
const fitsOneMore = (list: Json, row: Bag): boolean =>
  idsOf(list).length < LIST_MAX &&
  LIST_SPARE + jsonBytes(withoutAgain(list)) + jsonBytes(row) + 1 <= VALUE_MAX;

/**
 * Puts a list together so that it can travel: first without the pictures at its end, then without
 * titles. Those there is no room for are the ones nobody touched lately.
 */
function packed(value: Bag, all: Bag[], long: Log, cut: boolean): Json {
  const { again, ...rest } = shorten(long);
  const log: Log = { ...rest, again: new Set() };
  const at = (row: Bag): number => log.on.get(String(row.id)) ?? 0;
  const order = all
    .map((row, n) => ({ row, n, at: at(row) }))
    .sort(
      (a, b) =>
        b.at - a.at ||
        (a.at > 0 ? compareText(String(a.row.id), String(b.row.id)) : 0) ||
        a.n - b.n,
    )
    .slice(0, LIST_MAX);
  let over =
    LIST_SPARE +
    order.reduce((size, { row }) => size + jsonBytes(row) + 1, 0) -
    (VALUE_MAX - jsonBytes(writeLog(log)));
  for (let i = order.length - 1; i >= 0 && over > 0; i--) {
    const { poster } = order[i].row;
    if (typeof poster !== "string" || !poster) continue;
    over -= jsonBytes(poster) - 2;
    order[i] = { ...order[i], row: { ...order[i].row, poster: "" } };
  }
  while (over > 0 && order.length > 0) over -= jsonBytes(order.pop()!.row) + 1;
  const items = order.sort((a, b) => a.n - b.n).map(({ row }) => row);
  const here = new Set(items.map(({ id }) => id));
  for (const id of log.on.keys()) if (!here.has(id)) log.on.delete(id);
  const { more: _, ...kept } = value;
  const out: Bag = {
    ...kept,
    items,
    ...((cut || items.length < all.length) && { more: true }),
    log: writeLog(log),
  };
  return withAgain(out, new Set([...again].filter((id) => here.has(id)))) ?? out;
}

/**
 * The list with the titles that came back noted in its log, or null when there is no room. They
 * never take a title's place: an app that doesn't know them would put it back, without end.
 * Without them such a title only comes back once more.
 */
function withAgain(value: Bag, again: Set<string>): Bag | null {
  const log = readLog(value);
  if (!log || again.size === 0) return null;
  const out = { ...value, log: writeLog({ ...log, again }) };
  return LIST_SPARE + jsonBytes(out) <= VALUE_MAX ? out : null;
}

/** A list without what is noted in its log about titles that came back. */
function withoutAgain(list: Json): Json {
  const log = readLog(list);
  return log ? { ...bag(list), log: writeLog({ ...log, again: new Set() }) } : list;
}

/**
 * One list from two that were changed apart. For each title the last thing anyone did to it
 * counts, so it doesn't matter who hears of what first, and the same two always give the same list.
 * `base`: how the other side last had it. An older version doesn't say what it did, so that is told
 * from what differs.
 */
export function joinLists(base: KnownList | undefined, mine: SyncItem, theirs: SyncItem): Json {
  const logs = [readLog(mine.v), readLog(theirs.v)];
  const known = logs.flatMap((log) => (log ? [log.since] : []));
  const since = known.length > 0 ? Math.max(...known) : Math.min(mine.at, theirs.at);
  const claims = [
    claimsOf(mine, logs[0], logs[1], theirs, base),
    claimsOf(theirs, logs[1], logs[0], mine, base),
  ];
  const log = newLog(since);
  const on = new Set<string>();
  for (const id of new Set(claims.flatMap(({ ids, off }) => [...ids, ...off]))) {
    const [a, b] = claims.map((claim) => claim.title(id));
    // At the same moment: better one too many than one lost.
    const last = a && b ? (a.at > b.at || (a.at === b.at && a.isOn) ? a : b) : (a ?? b);
    if (!last) continue;
    if (last.isOn) on.add(id);
    if (last.at > since) (last.isOn ? log.on : log.off).set(id, last.at);
  }
  // Gone again as soon as a version without a log has the title.
  const heard = claims.filter((_, n) => !logs[n]);
  for (const id of [
    ...logs.flatMap((one) => [...(one?.again ?? [])]),
    ...claims.flatMap(({ spared }) => [...spared]),
  ])
    if (on.has(id) && !heard.some(({ ids }) => ids.has(id))) log.again.add(id);
  const [newer, older] = mine.at > theirs.at ? [mine.v, theirs.v] : [theirs.v, mine.v];
  const held = new Set(idsOf(newer));
  // Something new goes on top, as in the app; what was only beyond the end goes to the end.
  const rest = rowsOf(older).filter(({ id }) => on.has(id) && !held.has(id));
  const rows = [
    ...rest.filter(({ id }) => log.on.has(id)),
    ...rowsOf(newer).filter(({ id }) => on.has(id)),
    ...rest.filter(({ id }) => !log.on.has(id)),
  ].map(({ row }) => row);
  const names = claims.flatMap(({ named }, n) => {
    const { name } = bag(n === 0 ? mine.v : theirs.v);
    return named === undefined ? [] : [{ at: named, name: typeof name === "string" ? name : "" }];
  });
  const out: Bag = { ...bag(newer) };
  const last = names.sort((a, b) => b.at - a.at || compareText(b.name, a.name))[0];
  if (last) {
    out.name = last.name;
    if (last.at > since) log.named = last.at;
  }
  // The newer one is whole, and knows all that the older one has.
  const knows = new Set([...held, ...takenOffList(newer)]);
  const covered = mine.at !== theirs.at && idsOf(older).every((id) => knows.has(id));
  return packed(out, rows, log, isCut(newer) || (isCut(older) && !covered));
}

/** An iPhone may have found room for them where this device doesn't: that is no news. */
const sameAgain = (a: Log, b: Log, both: Json): boolean =>
  (a.again.size === b.again.size && [...a.again].every((id) => b.again.has(id))) ||
  (b.again.size === 0 && !withAgain(bag(both), a.again));

const sameMoments = (a: Moments, b: Moments): boolean =>
  a.size === b.size && [...a].every(([id, at]) => b.get(id) === at);

/**
 * `side` already says all that `both` does. What a list that is cut off leaves out is no news,
 * unless it was put on lately.
 */
function says(side: Json, both: Json): boolean {
  const a = readLog(side);
  const b = readLog(both);
  if (!a || !b || bag(side).name !== bag(both).name) return false;
  if (a.since !== b.since || a.named !== b.named || !sameMoments(a.off, b.off)) return false;
  if (!sameAgain(a, b, both)) return false;
  const here = new Set(idsOf(side));
  const all = new Set(idsOf(both));
  return (
    (isCut(both) || [...here].every((id) => all.has(id))) &&
    (isCut(side) || [...all].every((id) => here.has(id))) &&
    [...b.on].every(([id, at]) => a.on.get(id) === at) &&
    [...a.on].every(([id, at]) => !all.has(id) || b.on.get(id) === at)
  );
}

/**
 * What came in, with what was changed here put in. Null when it has nothing new for this device.
 * `same`: whether two values are the same.
 */
export function joinedList(
  base: KnownList | undefined,
  mine: SyncItem | undefined,
  theirs: SyncItem,
  same: (a: Json, b: Json) => boolean,
): SyncItem | null {
  if (!mine) return theirs;
  const newest = mine.at >= theirs.at ? null : theirs;
  if (!isList(mine.v) || !isList(theirs.v) || same(mine.v, theirs.v)) return newest;
  if (!readLog(mine.v) && !readLog(theirs.v)) return newest;
  const both = joinLists(base, mine, theirs);
  // Only a list that says more than one of the two gets a new time, or two devices would pass it
  // back and forth. The order is that of the newer one, also when nothing else is new in it.
  if (mine.at >= theirs.at && says(mine.v, both)) return null;
  if (theirs.at >= mine.at && says(theirs.v, both)) return theirs;
  return { at: Math.max(mine.at, theirs.at) + 1, v: both };
}
