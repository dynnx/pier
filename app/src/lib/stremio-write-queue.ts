import { takenOffFromHere } from "@/lib/stremio-listed";
import { libraryGetOneStrict, libraryLacks, libraryPut, type LibraryItem } from "@/lib/stremio";
import { withItemLock } from "@/lib/stremio-item-lock";
import {
  addMarks,
  itemTime as mtimeMs,
  joinMarks,
  marksLeft,
  marksOf,
  type WaitingMarks,
} from "@/lib/stremio-marks";
import {
  keyFingerprint,
  rosterProfileIds,
  stremioAccountId,
  stremioAccountOf,
  stremioKeySignedOut,
  subscribeStremioSignedOut,
} from "./stremio-session";
import { isNuvioProviderActive, profilesHere } from "./active-profile-id";

const KEY = "harbor.stremio.write-queue.v1";

/** What the person chose for a whole title. It goes on top of what the account holds by then. */
export type TitleChoice = {
  /** A film is watched. */
  film?: boolean;
  /** The title is on the watchlist. */
  saved?: boolean;
};

function withChoice(item: LibraryItem, { film, saved }: TitleChoice): LibraryItem {
  const next = { ...item, state: { ...item.state } } as LibraryItem;
  if (film !== undefined) {
    const times = typeof item.state?.timesWatched === "number" ? item.state.timesWatched : 0;
    Object.assign(next.state!, {
      flaggedWatched: film ? 1 : 0,
      timesWatched: film ? Math.max(1, times) : 0,
    });
  }
  if (saved !== undefined) Object.assign(next, { removed: !saved, temp: !saved });
  return next;
}

/** Whose write it is. After signing out only the account's name is kept, never its key. */
type Owner = { authKey?: string; account?: string };

/** What still waits after `sent` reached the account. */
function choiceLeft(waiting?: TitleChoice, sent?: TitleChoice): TitleChoice | undefined {
  const left = Object.entries(waiting ?? {}).filter(([key]) => !(sent && key in sent));
  return left.length > 0 ? Object.fromEntries(left) : undefined;
}

type Pending = Owner & {
  item: LibraryItem;
  marks?: WaitingMarks;
  /** The account had this title when the write was made. */
  known?: boolean;
  /** Only the place is taken off; everything else stays as the account has it. */
  cleared?: boolean;
  /** Made without ever seeing the account's record, so only its place means anything. */
  blank?: boolean;
  choice?: TitleChoice;
};

/** One made from a record of the account keeps the time that record was created. */
const wasKnown = ({ item, known }: Pending) =>
  known ?? (!!item._ctime && !!item._mtime && item._ctime !== item._mtime);

const queue = new Map<string, Pending>();
const activeWrites = new Map<string, symbol>();
let loaded = false;
let started = false;

/** Names an account without its key. A made-up id holds the start of the key, so that won't do. */
export function accountName(authKey: string): string {
  const id = stremioAccountId(authKey);
  return id.startsWith("stremio:") ? keyFingerprint(authKey) : id;
}

function queueKey(authKey: string, id: string): string {
  return JSON.stringify([accountName(authKey), id]);
}

const ownerOf = (authKey: string): Owner =>
  stremioKeySignedOut(authKey) ? { account: accountName(authKey) } : { authKey };

/** The key to send a write with: its own, or that of the same account when it is signed in again. */
function keyFor({ authKey, account }: Pending): string | undefined {
  if (authKey) return authKey;
  return rosterProfileIds()
    .map(stremioAccountOf)
    .find((held) => held && (held.id === account || keyFingerprint(held.authKey) === account))
    ?.authKey;
}

/** Takes the keys that `gone` names off the writes that wait, here and on disk. */
function forgetKeys(gone: (authKey: string) => boolean): void {
  load();
  let any = false;
  for (const pending of queue.values()) {
    if (!pending.authKey || !gone(pending.authKey)) continue;
    pending.account = accountName(pending.authKey);
    delete pending.authKey;
    any = true;
  }
  if (any) persist();
}
subscribeStremioSignedOut((authKey) => forgetKeys((held) => held === authKey));

/** Two writes for one title of one account, from when its keys each had their own. */
function joined(one: Pending | undefined, other: Pending): Pending {
  if (!one) return other;
  const [older, newer] = mtimeMs(one.item) > mtimeMs(other.item) ? [other, one] : [one, other];
  const marks = addMarks(older.marks, newer.marks);
  const choice = { ...older.choice, ...newer.choice };
  return { ...newer, ...(marks && { marks }), choice };
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(raw)) {
      for (const p of raw) {
        if (typeof p?.item?._id !== "string") continue;
        if (typeof p.authKey !== "string" && typeof p.account !== "string") continue;
        const key = p.authKey
          ? queueKey(p.authKey, p.item._id)
          : JSON.stringify([p.account, p.item._id]);
        queue.set(key, joined(queue.get(key), p));
      }
    }
  } catch {}
}

function persist(acknowledged = false): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...queue.values()]));
  } catch (error) {
    if (acknowledged) throw error;
  }
}

export function queuedWatched(
  id: string,
  authKey: string,
): { watched: string | null; flaggedWatched: number; mtime: number } | undefined {
  load();
  const p = queue.get(queueKey(authKey, id));
  if (!p) return undefined;
  const s = (p.item.state ?? {}) as Record<string, unknown>;
  const watched = typeof s.watched === "string" && s.watched.length > 0 ? s.watched : null;
  const flaggedWatched = typeof s.flaggedWatched === "number" ? s.flaggedWatched : 0;
  return { watched, flaggedWatched, mtime: mtimeMs(p.item) };
}

export type CloudLibraryPutResult = { ok: boolean; sealed: boolean };

type PutOptions = {
  acknowledged?: boolean;
  /** The episode marks this write is about; without them it only carries the account's. */
  marks?: WaitingMarks;
  /** The account could not be read just now: keep the write until it can be. */
  later?: boolean;
  /** The account had this title when the write was made. */
  known?: boolean;
  /** Only the place is taken off; everything else stays as the account has it. */
  cleared?: boolean;
  /** Made without ever seeing the account's record, so only its place means anything. */
  blank?: boolean;
  choice?: TitleChoice;
};

/**
 * Detailed result for callers that must distinguish an intentional Nuvio seal
 * from a successful Stremio write or a queued failure.
 */
export async function cloudLibraryPutDetailed(
  authKey: string,
  item: LibraryItem,
  options: PutOptions = {},
): Promise<CloudLibraryPutResult> {
  if (isNuvioProviderActive()) return { ok: true, sealed: true };
  load();
  const key = queueKey(authKey, item._id);
  const queuedAtStart = queue.get(key);
  const write = Symbol();
  activeWrites.set(key, write);
  try {
    if (options.later) throw new Error("The account has not been read.");
    await libraryPut(authKey, item);
    const queued = queue.get(key);
    if (queued) {
      // What was sent no longer waits, also when a newer place took the entry over meanwhile.
      const marks =
        queued.marks === queuedAtStart?.marks
          ? marksLeft(queued.marks, options.marks)
          : queued.marks;
      const choice =
        queued.choice === queuedAtStart?.choice
          ? choiceLeft(queued.choice, options.choice)
          : queued.choice;
      const done =
        queued === queuedAtStart &&
        activeWrites.get(key) === write &&
        mtimeMs(queued.item) <= mtimeMs(item);
      if (done && !marks && !choice) queue.delete(key);
      else queue.set(key, { ...queued, marks, choice });
      persist();
    }
    return { ok: true, sealed: false };
  } catch {
    if (activeWrites.get(key) !== write) {
      const waiting = queue.get(key);
      if (options.marks || options.choice) {
        const marks = addMarks(waiting?.marks, options.marks);
        const choice = { ...waiting?.choice, ...options.choice };
        queue.set(key, { ...(waiting ?? { ...ownerOf(authKey), item }), marks, choice });
        persist();
      }
      if (options.acknowledged)
        throw new Error("A newer library change replaced this pending write.");
      return { ok: false, sealed: false };
    }
    const existing = queue.get(key);
    if (!existing || options.marks || options.choice || mtimeMs(item) >= mtimeMs(existing.item)) {
      const newest = existing && mtimeMs(item) < mtimeMs(existing.item) ? existing.item : item;
      const marks = addMarks(existing?.marks, options.marks);
      const choice = { ...existing?.choice, ...options.choice };
      const known = options.known ?? existing?.known;
      queue.set(key, {
        ...ownerOf(authKey),
        item: newest,
        ...(marks && { marks }),
        ...(Object.keys(choice).length > 0 && { choice }),
        ...(known !== undefined && { known }),
        ...(options.cleared && newest === item && { cleared: true }),
        ...((newest === item ? options.blank : existing?.blank) && { blank: true }),
      });
      try {
        persist(options.acknowledged);
      } catch (error) {
        if (existing) queue.set(key, existing);
        else queue.delete(key);
        throw error;
      }
    }
    return { ok: false, sealed: false };
  } finally {
    if (activeWrites.get(key) === write) activeWrites.delete(key);
  }
}

export async function cloudLibraryPut(
  authKey: string,
  item: LibraryItem,
  options: PutOptions = {},
): Promise<boolean> {
  return (await cloudLibraryPutDetailed(authKey, item, options)).ok;
}

/** The account has a place in another episode than the card that was taken off. */
const isElsewhere = (remote: LibraryItem, seen: LibraryItem) =>
  (remote.state?.video_id ?? null) !== (seen.state?.video_id ?? null) &&
  mtimeMs(remote) !== mtimeMs(seen) &&
  !!remote.state?.timeOffset;

const watchedAt = ({ state }: LibraryItem) => Date.parse(String(state?.lastWatched ?? ""));

/** More than one person on this device uses the account, so a place in it may be another one's. */
function usedByTwo(authKey: string): boolean {
  const account = accountName(authKey);
  const people = profilesHere();
  const users = people.filter(({ id, shareStremioWith }) => {
    const source = people.some((one) => one.id === shareStremioWith) ? shareStremioWith! : id;
    const held = stremioAccountOf(source);
    return !!held && (held.authKey === authKey || accountName(held.authKey) === account);
  });
  return users.length > 1;
}

/** An answer that took longer says nothing about the moment of the tap. */
const RIGHT_NOW_MS = 10_000;

/**
 * Taking the show off also ends its place in another episode, if that was surely there before.
 * Without `tappedAt`, or when that is long ago, only one no newer than the card's own is.
 */
function endsToo(
  authKey: string,
  remote: LibraryItem,
  seen: LibraryItem,
  tappedAt?: number,
): boolean {
  const rightNow = tappedAt !== undefined && Date.now() - tappedAt <= RIGHT_NOW_MS;
  return watchedAt(remote) <= (rightNow ? tappedAt : watchedAt(seen)) && !usedByTwo(authKey);
}

/** `record` still has its place; `at` is when the show was taken off. */
export type EndedPlace = { authKey: string; record: LibraryItem; at: number };
let onPlaceEnded: ((ended: EndedPlace) => void) | null = null;

/** Hears of a place that ended together with the card of another episode. */
export function listenForEndedPlace(listener: (ended: EndedPlace) => void): void {
  onPlaceEnded = listener;
}

/** The account's record without its place. */
function withoutPlace(remote: LibraryItem): LibraryItem {
  return { ...remote, state: { ...remote.state, timeOffset: 0 } } as LibraryItem;
}

/** The account's record with the place of one that was made without it. */
function withPlace(remote: LibraryItem, made: LibraryItem): LibraryItem {
  const { lastWatched, timeWatched, timeOffset, duration, video_id, flaggedWatched } =
    (made.state ?? {}) as Record<string, unknown>;
  const place = { lastWatched, timeWatched, timeOffset, duration, video_id };
  const held = remote.state as Record<string, unknown> | undefined;
  const times = typeof held?.timesWatched === "number" ? held.timesWatched : 0;
  let seen = {};
  if (flaggedWatched) seen = { flaggedWatched: 1, timesWatched: times + 1 };
  else if (held?.video_id !== video_id) seen = { flaggedWatched: 0 };
  return {
    ...remote,
    _mtime: made._mtime,
    state: { ...remote.state, ...place, ...seen },
  } as LibraryItem;
}

/** Takes a title's place off the account and changes nothing else there. */
export function clearCloudPlace(
  authKey: string,
  seen: LibraryItem,
  now: string,
  options: { acknowledged?: boolean } = {},
): Promise<boolean> {
  if (isNuvioProviderActive()) return Promise.resolve(true);
  const tappedAt = Date.now();
  return withItemLock(seen._id, async () => {
    const remote = await libraryGetOneStrict(authKey, seen._id).catch(() => null);
    if (remote && isElsewhere(remote, seen)) {
      if (!endsToo(authKey, remote, seen, tappedAt)) return true;
      onPlaceEnded?.({ authKey, record: remote, at: tappedAt });
    }
    const next = withoutPlace(remote ?? seen);
    const _mtime = new Date(Math.max(Date.parse(now), mtimeMs(remote) + 1)).toISOString();
    return cloudLibraryPut(
      authKey,
      { ...next, _mtime },
      { ...options, later: !remote, known: true, cleared: true },
    );
  });
}

/** Keeps a write on this device before it is tried, for when the app closes on the way. */
export function holdWrite(authKey: string, item: LibraryItem): void {
  if (isNuvioProviderActive()) return;
  load();
  const key = queueKey(authKey, item._id);
  const waiting = queue.get(key);
  if (waiting && mtimeMs(waiting.item) > mtimeMs(item)) return;
  queue.set(key, {
    ...waiting,
    ...ownerOf(authKey),
    item,
    known: true,
    cleared: false,
    blank: false,
  });
  persist();
}

/** Marks that did not reach the account yet, to go along with a write that can. */
export function waitingMarks(authKey: string, id: string): WaitingMarks | undefined {
  load();
  return queue.get(queueKey(authKey, id))?.marks;
}

/** This choice reached the account, so an older one no longer waits. */
export function settleChoice(authKey: string, id: string, kind: keyof TitleChoice): void {
  load();
  const key = queueKey(authKey, id);
  const waiting = queue.get(key);
  if (waiting?.choice?.[kind] === undefined) return;
  const choice = choiceLeft(waiting.choice, { [kind]: true });
  // Without a time it was only there for its choices and marks.
  if (!choice && !waiting.marks && !mtimeMs(waiting.item)) queue.delete(key);
  else queue.set(key, { ...waiting, choice });
  persist();
}

/** Choices made while the account gave no answer. `item` is only sent when it lacks the title. */
export function keepChanges(
  authKey: string,
  item: LibraryItem,
  { marks, choice }: { marks?: WaitingMarks; choice?: TitleChoice },
  known: boolean,
): void {
  load();
  const key = queueKey(authKey, item._id);
  const waiting = queue.get(key);
  // Without a time of its own it never counts as newer than what the account holds.
  const { _mtime: _, ...untimed } = item;
  queue.set(key, {
    ...(waiting ?? { ...ownerOf(authKey), item: untimed as LibraryItem, known }),
    marks: addMarks(waiting?.marks, marks),
    choice: { ...waiting?.choice, ...choice },
  });
  persist();
}

async function sendPending(key: string, pending: Pending): Promise<void> {
  const { marks, choice = {} } = pending;
  const authKey = keyFor(pending);
  // Its account is signed out: it waits until that same one is back.
  if (!authKey) return;
  const chosen = Object.keys(choice).length > 0;
  let { item } = pending;
  const put = (next: LibraryItem) =>
    choice.saved === false
      ? takenOffFromHere(authKey, next._id, () => libraryPut(authKey, next))
      : libraryPut(authKey, next);
  // An account that can't be read is not an empty one: this throws and the write keeps waiting.
  const remote = await libraryGetOneStrict(authKey, item._id);
  if (queue.get(key) !== pending) return;
  // Nor is a title it had before gone: Stremio keeps removed ones, marked as removed.
  // Only its own list, asked for since, can say that it never had it.
  const madeAt = mtimeMs(item) || Date.parse(String(item._ctime));
  if (!remote && wasKnown(pending) && !libraryLacks(authKey, item._id, madeAt)) return;
  const done = (left?: WaitingMarks) => {
    const waiting = queue.get(key);
    if (waiting === pending && !left) queue.delete(key);
    // A newer place may have taken the entry over: that still has to go, what was sent doesn't.
    else if (waiting)
      queue.set(key, {
        ...waiting,
        marks: waiting.marks === marks ? left : waiting.marks,
        choice: waiting.choice === pending.choice ? undefined : waiting.choice,
      });
  };
  const elsewhere = !!pending.cleared && !!remote && isElsewhere(remote, item);
  const ended = elsewhere && endsToo(authKey, remote, item);
  // An older place in another episode ends whatever else was changed in the title since.
  const outdated =
    !ended && !!remote && Math.floor(mtimeMs(remote) / 1000) >= Math.floor(mtimeMs(item) / 1000);
  // Nothing to take off the watchlist of an account that never had the title.
  if (!remote && choice.saved === false && choice.film === undefined && !mtimeMs(item) && !marks)
    return done();
  if (outdated && !marks && !chosen) return done();
  if (pending.cleared && remote && !outdated) {
    if (elsewhere && !ended && !marks && !chosen) return done();
    const at = mtimeMs(item);
    if (ended) onPlaceEnded?.({ authKey, record: remote, at });
    // The time of the take-off, not of sending: what was begun elsewhere since is newer.
    const _mtime = new Date(Math.max(at, mtimeMs(remote) + 1)).toISOString();
    item = { ...(elsewhere && !ended ? remote : withoutPlace(remote)), _mtime };
  }
  if (pending.blank && remote && !outdated) item = withPlace(remote, item);
  // The account's marks are newer than the ones this write was made with, whoever wrote last.
  let watched = marksOf(remote) ?? marksOf(item);
  let left: WaitingMarks | undefined;
  if (marks) {
    try {
      watched = await joinMarks(remote, marks);
    } catch {
      left = marks;
    }
    if (queue.get(key) !== pending) return;
  }
  if (outdated && remote) {
    if (left) return;
    if (watched === marksOf(remote) && !chosen) return done();
    const now = new Date(Math.max(Date.now(), mtimeMs(remote) + 1)).toISOString();
    const base = marks ? { ...remote, state: { ...remote.state, watched } } : remote;
    await put({ ...withChoice(base as LibraryItem, choice), _mtime: now });
    return done();
  }
  // Queued playback progress must preserve the current explicit bookmark state.
  const removed = remote ? remote.removed === true : true;
  const temp = removed || (remote ? remote.temp === true : true);
  const state = item.state && { ...item.state, watched };
  const _mtime = item._mtime ?? new Date().toISOString();
  const next = { ...item, state, removed, temp, _mtime } as LibraryItem;
  await put(chosen ? withChoice(next, choice) : next);
  done(left);
}

export async function flushWriteQueue(): Promise<void> {
  // Nuvio mode seals Stremio writes, but the queue must survive so unsynced
  // changes replay when the Stremio provider is active again.
  if (isNuvioProviderActive()) return;
  load();
  if (queue.size === 0) return;
  // Snapshot this pass: writes queued during an awaited request belong to the next pass.
  // eslint-disable-next-line unicorn/no-useless-spread
  for (const [key, pending] of [...queue.entries()])
    await withItemLock(pending.item._id, () => sendPending(key, pending)).catch(() => {});
  persist();
}

export function startWriteQueueFlusher(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  // An older version kept the key of an account that was signed out since.
  const signedIn = new Set(rosterProfileIds().map((id) => stremioAccountOf(id)?.authKey));
  forgetKeys((authKey) => !signedIn.has(authKey));
  window.addEventListener("online", () => {
    if (!isNuvioProviderActive()) void flushWriteQueue();
  });
  window.setInterval(() => {
    if (!isNuvioProviderActive()) void flushWriteQueue();
  }, 60000);
  window.addEventListener("harbor:account-provider-changed", (e) => {
    const detail = (e as CustomEvent)?.detail;
    if (detail?.provider === "stremio" || !isNuvioProviderActive()) {
      void flushWriteQueue();
    }
  });
  if (!isNuvioProviderActive() && queue.size > 0) void flushWriteQueue();
}
