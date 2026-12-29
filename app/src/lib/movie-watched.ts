import {
  isNuvioProviderActive,
  nuvioWatchedScope,
  canPersistWatched,
  primaryProfileId,
  getNuvioActiveSlot,
} from "./active-profile-id";
import { useSyncExternalStore } from "react";
import { alsoOnOwnTicks, onOwnTicks, ticksProfile } from "@/lib/ticks-of";
import { syncDurableStore } from "./durable-store";
import {
  dropPendingCritical,
  isLost,
  isReadableList,
  noteIfLost,
  persistCritical,
  waitingItem,
} from "./storage-recovery";

const KEY_PREFIX = "harbor.moviewatched.v1.";
const LEGACY_KEY = "harbor.moviewatched.v1";

const subs = new Set<() => void>();
let version = 0;
let cache: Set<string> | null = null;

export function movieWatchedStoreKey(slotOrProfile?: string | number): string {
  if (isNuvioProviderActive()) {
    const slot =
      slotOrProfile != null ? Number(slotOrProfile) || getNuvioActiveSlot() : getNuvioActiveSlot();
    return `harbor.moviewatched.${nuvioWatchedScope(slot)}`;
  }
  const id = slotOrProfile ? String(slotOrProfile) : ticksProfile();
  return id ? KEY_PREFIX + id : LEGACY_KEY;
}

function storeKey(): string {
  return movieWatchedStoreKey();
}

function migrateLegacy(): void {
  if (isNuvioProviderActive()) return;
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (!legacy) return;
    const pid = primaryProfileId();
    if (!pid) return;
    const perKey = KEY_PREFIX + pid;
    if (!localStorage.getItem(perKey)) localStorage.setItem(perKey, legacy);
    localStorage.removeItem(LEGACY_KEY);
    syncDurableStore();
  } catch {
    /* noop */
  }
}

let currentScope = "";

function load(): Set<string> {
  const sk = storeKey();
  if (cache && currentScope === sk) return cache;
  currentScope = sk;
  migrateLegacy();
  try {
    const arr = JSON.parse(waitingItem(sk) ?? "[]");
    cache = new Set(
      Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [],
    );
  } catch {
    cache = new Set();
  }
  return cache;
}

function persist(next: Set<string>, sk = storeKey()): void {
  if (!canPersistWatched()) return;
  if (sk === storeKey()) {
    currentScope = sk;
    cache = next;
    version += 1;
  }
  noteIfLost(sk);
  persistCritical(sk, JSON.stringify([...next]));
  if (onOwnTicks()) return;
  for (const fn of subs) fn();
}

/** Apply one verified Nuvio snapshot without quadratic storage writes. */
export function reconcileNuvioMovieWatched(
  slot: number,
  serverIds: ReadonlySet<string>,
  accountId: string,
  preserveIds?: ReadonlySet<string>,
): void {
  if (!accountId) return;
  const key = `harbor.moviewatched.${nuvioWatchedScope(slot, accountId)}`;
  let previous: string[] = [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(parsed))
      previous = parsed.filter((id): id is string => typeof id === "string");
  } catch {
    // Replace malformed cache with the verified cloud state.
  }
  const next = new Set(serverIds);
  if (preserveIds) {
    for (const id of preserveIds) next.add(id);
  }
  if (previous.length === next.size && previous.every((id) => next.has(id))) return;
  persistCritical(key, JSON.stringify([...next]));
  if (storeKey() === key) {
    currentScope = key;
    cache = next;
  }
  version += 1;
  for (const fn of subs) fn();
}

export function isMovieWatchedLocal(
  metaId: string,
  altIds?: Array<string | null | undefined>,
): boolean {
  const set = load();
  const clean = metaId.replace(/^(movie|tmdb|series):/, "").trim();
  const variants = [metaId, clean, `movie:${clean}`, `tmdb:${clean}`];
  for (const v of variants) {
    if (set.has(v)) return true;
  }
  if (altIds) {
    for (const alt of altIds) {
      if (alt) {
        const altClean = alt.replace(/^(movie|tmdb|series):/, "").trim();
        for (const av of [alt, altClean, `movie:${altClean}`, `tmdb:${altClean}`]) {
          if (set.has(av)) return true;
        }
      }
    }
  }
  return false;
}

export function movieWatchedIds(): Set<string> {
  return load();
}

const EMPTY_MOVIE_WATCHED_IDS: Set<string> = new Set();

export function useMovieWatchedIds(): Set<string> {
  return useSyncExternalStore(subscribeMovieWatched, load, () => EMPTY_MOVIE_WATCHED_IDS);
}

const MARKS_PREFIX = "harbor.moviewatched.marks.v1.";
/** Ticked by a service that does not say when. */
const UNDATED = 1;

const plainId = (id: string): string => id.replace(/^(movie|tmdb|series):/, "").trim();

/** When each film was ticked, or minus when it was unticked, in milliseconds. By plain id. */
function readMarks(profile: string): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(waitingItem(MARKS_PREFIX + profile) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter((entry): entry is [string, number] => Number.isFinite(entry[1])),
    );
  } catch {
    return {};
  }
}

function noteMarks(marks: Array<[string, number]>, profileOrSlot?: string | number): void {
  if (isNuvioProviderActive() || !canPersistWatched()) return;
  const profile = profileOrSlot ? String(profileOrSlot) : ticksProfile();
  if (!profile) return;
  const next = { ...readMarks(profile), ...Object.fromEntries(marks) };
  persistCritical(MARKS_PREFIX + profile, JSON.stringify(next));
}

/** When the person last unticked this film, or 0. */
export function movieUnwatchedAt(metaId: string): number {
  if (isNuvioProviderActive()) return 0;
  return Math.max(0, -(readMarks(ticksProfile())[plainId(metaId)] ?? 0));
}

export type MovieMarks = {
  /** Nothing was ever kept here, or it was lost: not the same as everything unticked. */
  absent: boolean;
  watched: ReadonlySet<string>;
  unwatched: ReadonlySet<string>;
  remote: ReadonlySet<string>;
  at: (id: string) => number | undefined;
};

/** Every film by its plain id, or null when they can't be read or are not Pier's. */
export function movieMarksToSync(): MovieMarks | null {
  if (isNuvioProviderActive() || !canPersistWatched()) return null;
  const watched = new Set([...load()].map(plainId));
  const raw = localStorage.getItem(storeKey());
  if (!isReadableList(raw)) return null;
  const marks = readMarks(ticksProfile());
  const ids = Object.keys(marks);
  return {
    absent: (raw === null && ids.length === 0) || isLost(storeKey()),
    watched,
    unwatched: new Set(ids.filter((id) => marks[id] < 0 && !watched.has(id))),
    remote: new Set(ids.filter((id) => marks[id] === UNDATED && watched.has(id))),
    at: (id) => (Math.abs(marks[id] ?? 0) > UNDATED ? Math.abs(marks[id]) : undefined),
  };
}

/** What other devices ticked and unticked. Only kept here, not sent on to any service. */
export function placeSyncedMovieMarks(
  tick: ReadonlyMap<string, number>,
  untick: ReadonlyMap<string, number>,
): void {
  if (isNuvioProviderActive() || !canPersistWatched()) return;
  if (tick.size === 0 && untick.size === 0) return;
  const next = new Set(load());
  const variants = (id: string) => [id, `movie:${id}`, `tmdb:${id}`];
  for (const id of tick.keys()) for (const v of variants(id)) next.add(v);
  const gone = new Set(untick.keys());
  for (const held of next) if (gone.has(plainId(held))) next.delete(held);
  noteMarks([...tick, ...[...untick].map(([id, at]): [string, number] => [id, -at])]);
  persist(next);
}

/** Who says so. Starting a film again is not unticking it, though it leaves the list here. */
export type MovieMarkFrom = "person" | "service" | "rewatch";

const markFor = (watched: boolean, from: MovieMarkFrom): number | null => {
  if (from === "person") return watched ? Date.now() : -Date.now();
  return from === "service" && watched ? UNDATED : null;
};

export function setMovieWatchedLocal(
  metaId: string,
  watched: boolean,
  profileOrSlot?: string | number,
  from: MovieMarkFrom = "person",
): void {
  const sk = movieWatchedStoreKey(profileOrSlot);
  let s: Set<string>;
  if (sk === storeKey() && sk === currentScope && cache) {
    s = cache;
  } else {
    try {
      const arr = JSON.parse(waitingItem(sk) ?? "[]");
      s = new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
    } catch {
      s = new Set();
    }
  }
  const clean = metaId.replace(/^(movie|tmdb|series):/, "").trim();
  const variants = Array.from(new Set([metaId, clean, `movie:${clean}`, `tmdb:${clean}`]));
  const next = new Set(s);
  for (const v of variants) {
    if (watched) next.add(v);
    else next.delete(v);
  }
  persist(next, sk);
  const mark = markFor(watched, from);
  if (mark !== null) noteMarks([[clean, mark]], profileOrSlot);
  if (from !== "service" && profileOrSlot == null)
    alsoOnOwnTicks(() => setMovieWatchedLocal(metaId, watched, undefined, from));
}

export function setMovieWatchedLocalAcknowledged(
  metaId: string,
  watched: boolean,
  profileOrSlot?: string | number,
): void {
  if (!canPersistWatched()) return;
  const sk = movieWatchedStoreKey(profileOrSlot);
  let s: Set<string>;
  if (sk === storeKey() && sk === currentScope && cache) {
    s = cache;
  } else {
    try {
      const arr = JSON.parse(waitingItem(sk) ?? "[]");
      s = new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
    } catch {
      s = new Set();
    }
  }
  const clean = metaId.replace(/^(movie|tmdb|series):/, "").trim();
  const variants = Array.from(new Set([metaId, clean, `movie:${clean}`, `tmdb:${clean}`]));
  const next = new Set(s);
  for (const v of variants) {
    if (watched) next.add(v);
    else next.delete(v);
  }
  if (onOwnTicks()) persistCritical(sk, JSON.stringify([...next]));
  else {
    localStorage.setItem(sk, JSON.stringify([...next]));
    dropPendingCritical(sk);
  }
  syncDurableStore();
  noteMarks([[clean, watched ? Date.now() : -Date.now()]], profileOrSlot);
  if (sk === storeKey()) {
    currentScope = sk;
    cache = next;
    version += 1;
    if (!onOwnTicks()) for (const fn of subs) fn();
  }
  if (profileOrSlot == null)
    alsoOnOwnTicks(() => setMovieWatchedLocalAcknowledged(metaId, watched));
}

export function subscribeMovieWatched(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function movieWatchedVersion(): number {
  return version;
}

export function clearMovieWatched(profileOrSlot?: string | number): void {
  const sk = movieWatchedStoreKey(profileOrSlot);
  try {
    const keys = [sk];
    if (!isNuvioProviderActive())
      keys.push(MARKS_PREFIX + (profileOrSlot ? String(profileOrSlot) : ticksProfile()));
    for (const key of keys) {
      localStorage.removeItem(key);
      dropPendingCritical(key);
    }
    if (profileOrSlot == null) {
      localStorage.removeItem(LEGACY_KEY);
    }
  } catch {}
  syncDurableStore();
  currentScope = "";
  cache = null;
  version += 1;
  for (const fn of subs) fn();
}

export function clearAllNuvioMovieWatched(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith("harbor.moviewatched.nuvio.v1.") ||
          k.startsWith("harbor.moviewatched.nuvio."))
      ) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch {}
  currentScope = "";
  cache = null;
  version += 1;
  for (const fn of subs) fn();
}

export function resetMovieWatchedCache(): void {
  currentScope = "";
  cache = null;
  version += 1;
  for (const fn of subs) fn();
}

if (typeof window !== "undefined") {
  const onReset = () => {
    currentScope = "";
    cache = null;
    version += 1;
    for (const fn of subs) fn();
  };
  window.addEventListener("harbor:active-profile-changed", onReset);
  window.addEventListener("harbor:profiles-updated", onReset);
  window.addEventListener("harbor:account-provider-changed", onReset);
  window.addEventListener("harbor:nuvio-profile-changed", onReset);
  window.addEventListener("harbor:nuvio-state-changed", onReset);
  window.addEventListener("harbor:watched-changed", onReset);
}
