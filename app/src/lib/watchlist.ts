import { useEffect, useMemo, useState } from "react";
import {
  activeScopedProfileId as currentHarborProfileId,
  activeProfileId as borrowerId,
  activeProfileIsPrimary,
} from "@/lib/active-profile-id";
import { getRefractKey, refractEnabled, syncRefractWatchlist } from "@/lib/refract/client";
import {
  addToWatchlist as traktAdd,
  removeFromWatchlist as traktRemove,
} from "@/lib/trakt/watchlist";
import { stremioIdToTraktTarget } from "@/lib/trakt/ids";
import {
  addToWatchlist as simklAdd,
  removeFromWatchlist as simklRemove,
} from "@/lib/simkl/watchlist";
import { stremioIdToSimklTarget } from "@/lib/simkl/ids";
import { isAuthenticated as simklConnected } from "@/lib/simkl/session";
import { setItemWithRecovery, freeStorageSpace } from "@/lib/storage-recovery";
import { durableSetItem, syncDurableStore } from "@/lib/durable-store";
import { noteBack, noteTakenElsewhere, noteTakenOff, type TakenElsewhere } from "@/lib/taken-off";
import { borrows } from "@/lib/tv-link/borrowed";
import { listedBy, type StremioRemoval } from "@/lib/stremio-listed";
import { ANIME_CLOUD_ID, cloudWriteId } from "@/lib/stremio";
import { bookmarkInCloud } from "@/lib/stremio-bookmark";
import { readActiveStremioAuthKey } from "@/lib/auth";
import { cloudReachOf, watchlistImdbId } from "@/lib/watchlist-cloud-id";
import { persistableAddonOrigin, persistableVideos, type Meta } from "@/lib/cinemeta";
import { isNuvioProviderActive, resolveNuvioProfileIndex } from "@/lib/nuvio/nuvio-sync";
import {
  addNuvioLibraryItem,
  removeNuvioLibraryItem,
  flushNuvioLibraryMutations,
  readCachedNuvioLibrary,
  isNuvioItemInLibrary,
} from "@/lib/nuvio/nuvio-library";

const KEY_PREFIX = "harbor.watchlist.v1.";
const LEGACY_KEY = "harbor.watchlist.v1";
const AGG_KEY_PREFIX = "harbor.watchlist.aggregate.v1.";
const LEGACY_AGG_KEY = "harbor.watchlist.aggregate.v1";
const PROFILES_KEY = "harbor.profiles.v1";
const subs = new Set<() => void>();

export type LocalEntry = {
  id: string;
  type: "movie" | "series";
  name: string;
  poster?: string;
  addedAt: number;
  /** When another device put it on, by that one's clock. `addedAt` is when it came here. */
  putOn?: number;
  /**
   * When a person last put it on the list, here or on the device it came from. `addedAt` is when
   * it got here.
   */
  syncedAt?: number;
  imdbId?: string | null;
  addonOrigin?: Meta["addonOrigin"];
  videos?: Meta["videos"];
};

export type WatchlistInput = {
  id: string;
  type?: string;
  name?: string;
  poster?: string;
  imdbId?: string | null;
  background?: string | null;
  logo?: string | null;
  description?: string | null;
  releaseInfo?: string | null;
  imdbRating?: number | string | null;
  genres?: string[];
  posterShape?: "POSTER" | "SQUARE" | "LANDSCAPE";
  addonOrigin?: Meta["addonOrigin"];
  videos?: Meta["videos"];
};

/** With the storage full the newest list is only in here, by the store it belongs to. */
const unsavedLists = new Map<string, Map<string, LocalEntry>>();
let cachedLocalKey: string | undefined;
let cachedLocalRaw: string | null | undefined;
let cachedLocalEntries = new Map<string, LocalEntry>();

function activeProfileId(): string {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return "";
    const s = JSON.parse(raw) as {
      activeId?: string;
      profiles?: Array<{ id?: string; isPrimary?: boolean; shareStremioWith?: string | null }>;
    };
    const profiles = Array.isArray(s.profiles) ? s.profiles : [];
    const active = profiles.find((p) => p.id === s.activeId) ?? null;
    const own = active?.id ?? profiles.find((p) => p?.isPrimary)?.id ?? "";
    if (!own) return "";
    if (active && typeof active.shareStremioWith === "string" && active.shareStremioWith) {
      const shared = profiles.find((p) => p.id === active.shareStremioWith);
      if (shared?.id) return shared.id;
    }
    return own;
  } catch {
    return "";
  }
}

function primaryProfileId(): string {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    const s = raw
      ? (JSON.parse(raw) as { profiles?: Array<{ id?: string; isPrimary?: boolean }> })
      : null;
    const primary = s?.profiles?.find((p) => p?.isPrimary);
    return (primary && typeof primary.id === "string" && primary.id) || activeProfileId();
  } catch {
    return activeProfileId();
  }
}

function storeKey(): string {
  if (isNuvioProviderActive()) {
    const slot = resolveNuvioProfileIndex();
    return `${KEY_PREFIX}nuvio.slot.${slot}`;
  }
  const id = activeProfileId();
  return id ? KEY_PREFIX + id : LEGACY_KEY;
}

/** Where the list of the open profile is kept. */
export const watchlistStore = (): string => storeKey();

/** Where the list `profile` has itself is kept, whoever's account it uses here. */
export const ownWatchlistStore = (profile: string): string => KEY_PREFIX + profile;

/** The rows of a list that isn't the one in use, or null when it can't be read. */
function rowsIn(key: string): unknown[] | null {
  const unsaved = unsavedLists.get(key);
  if (unsaved) return [...unsaved.values()];
  try {
    const held: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(held) ? held : null;
  } catch {
    return null;
  }
}

/** Kept in memory while the storage is full, as the list in use is. */
function writeRows(key: string, rows: unknown[]): void {
  if (setItemWithRecovery(key, JSON.stringify(rows))) unsavedLists.delete(key);
  else unsavedLists.set(key, new Map(rows.flatMap(asEntry).map((entry) => [entry.id, entry])));
}

/** The list `profile` has itself, or null when it can't be read. */
export const readOwnWatchlist = (profile: string): LocalEntry[] | null =>
  rowsIn(ownWatchlistStore(profile))?.flatMap(asEntry) ?? null;

/**
 * What a person puts on or takes off while they use somebody else's account goes on their own list
 * as well: the other one's list is not told to their other devices. Two seasons can have the same
 * IMDb id, so only `alsoTwins` goes by that, where the list in use does so too.
 */
function pressedOnOwnList(ids: Iterable<string>, put: LocalEntry | null, alsoTwins = false): void {
  if (!borrows("account")) return;
  const key = ownWatchlistStore(borrowerId());
  const rows = rowsIn(key);
  // One that can't be read stays as it is.
  if (!rows) return;
  const names = new Set(ids);
  const same = rows.filter((row) =>
    asEntry(row).some(
      ({ id, imdbId }) => names.has(id) || (alsoTwins && !!imdbId && names.has(imdbId)),
    ),
  );
  const rest = rows.filter((row) => !same.includes(row));
  if (put) noteBack(key, (id) => id === put.id);
  else noteTakenOff(key, new Set([...names, ...same.flatMap(asEntry).map(({ id }) => id)]));
  if (put || same.length > 0) writeRows(key, put ? [...rest, put] : rest);
}

function aggStoreKey(): string {
  if (isNuvioProviderActive()) {
    const slot = resolveNuvioProfileIndex();
    return `${AGG_KEY_PREFIX}nuvio.slot.${slot}`;
  }
  const id = activeProfileId();
  return id ? AGG_KEY_PREFIX + id : LEGACY_AGG_KEY;
}

function migrateLegacy(): void {
  if (isNuvioProviderActive()) return;
  try {
    const pid = primaryProfileId();
    if (!pid) return;
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const perKey = KEY_PREFIX + pid;
      if (!localStorage.getItem(perKey)) localStorage.setItem(perKey, legacy);
      localStorage.removeItem(LEGACY_KEY);
      syncDurableStore();
    }
    const legacyAgg = localStorage.getItem(LEGACY_AGG_KEY);
    if (legacyAgg) {
      const perKey = AGG_KEY_PREFIX + pid;
      if (!localStorage.getItem(perKey)) localStorage.setItem(perKey, legacyAgg);
      localStorage.removeItem(LEGACY_AGG_KEY);
    }
  } catch {
    /* noop */
  }
}

function inferType(id: string): "movie" | "series" {
  return id.includes(":tv:") || id.includes(":series:") ? "series" : "movie";
}

function validTt(v: unknown): string | null {
  return typeof v === "string" && /^tt\d+$/.test(v) ? v : null;
}

function normalizeType(type: string | undefined, id: string): "movie" | "series" {
  if (type === "series" || type === "tv") return "series";
  if (type === "movie") return "movie";
  return inferType(id);
}

function toEntry(input: string | WatchlistInput): LocalEntry {
  const now = Date.now();
  if (typeof input === "string") {
    return {
      id: input,
      type: inferType(input),
      name: "",
      addedAt: now,
      syncedAt: now,
      imdbId: null,
    };
  }
  return {
    id: input.id,
    type: normalizeType(input.type, input.id),
    name: input.name ?? "",
    poster: input.poster,
    addedAt: now,
    syncedAt: now,
    imdbId: validTt(input.imdbId),
    addonOrigin: persistableAddonOrigin(input.addonOrigin),
    videos: persistableVideos(input.videos),
  };
}

/** A row of a saved list, of which the oldest ones are only the title's id. */
function asEntry(row: unknown): LocalEntry[] {
  if (typeof row === "string")
    return [{ id: row, type: inferType(row), name: "", addedAt: 0, imdbId: null }];
  const e = row as Record<keyof LocalEntry, unknown> | null;
  if (!e || typeof e !== "object" || typeof e.id !== "string") return [];
  return [
    {
      id: e.id,
      type: e.type === "series" ? "series" : "movie",
      name: typeof e.name === "string" ? e.name : "",
      poster: typeof e.poster === "string" ? e.poster : undefined,
      addedAt: typeof e.addedAt === "number" ? e.addedAt : 0,
      ...(typeof e.putOn === "number" ? { putOn: e.putOn } : {}),
      ...(typeof e.syncedAt === "number" ? { syncedAt: e.syncedAt } : {}),
      imdbId: validTt(e.imdbId),
      addonOrigin: persistableAddonOrigin(e.addonOrigin as Meta["addonOrigin"]),
      videos: persistableVideos(e.videos as Meta["videos"]),
    },
  ];
}

function readSnapshot(): Map<string, LocalEntry> {
  if (isNuvioProviderActive()) {
    const slot = resolveNuvioProfileIndex();
    const nuvio = readCachedNuvioLibrary(slot);
    const map = new Map<string, LocalEntry>();
    for (const item of nuvio) {
      if (item && item.content_id) {
        map.set(item.content_id, {
          id: item.content_id,
          type: item.content_type === "series" ? "series" : "movie",
          name: item.name,
          poster: item.poster || undefined,
          addedAt: item.added_at,
          imdbId: validTt(item.content_id),
        });
      }
    }
    return map;
  }
  const unsaved = unsavedLists.get(storeKey());
  if (unsaved) return unsaved;
  migrateLegacy();
  const map = new Map<string, LocalEntry>();
  try {
    const key = storeKey();
    const raw = localStorage.getItem(key);
    if (key === cachedLocalKey && raw === cachedLocalRaw) return cachedLocalEntries;
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(arr)) return map;
    for (const entry of arr.flatMap(asEntry)) map.set(entry.id, entry);
    cachedLocalKey = key;
    cachedLocalRaw = raw;
    cachedLocalEntries = map;
  } catch {
    return new Map();
  }
  return map;
}

// Writers own a mutable copy; badge checks share the parsed snapshot across all cards.
function read(): Map<string, LocalEntry> {
  return new Map(readSnapshot());
}

function write(map: Map<string, LocalEntry>) {
  noteBack(storeKey(), (id) => map.has(id));
  if (isNuvioProviderActive()) {
    try {
      durableSetItem(storeKey(), JSON.stringify(Array.from(map.values())));
    } catch {}
    for (const s of subs) s();
    return;
  }
  const payload = JSON.stringify(Array.from(map.values()));
  const ok = setItemWithRecovery(storeKey(), payload);
  if (!ok) {
    freeStorageSpace();
    const retry = setItemWithRecovery(storeKey(), payload);
    if (!retry) {
      unsavedLists.set(storeKey(), new Map(map));
      console.warn("[watchlist] localStorage exhausted, holding watchlist in memory only");
    } else {
      unsavedLists.delete(storeKey());
    }
  } else {
    unsavedLists.delete(storeKey());
  }
  for (const s of subs) s();
}

export function readLocalEntries(): LocalEntry[] {
  if (isNuvioProviderActive()) {
    const slot = resolveNuvioProfileIndex();
    const nuvio = readCachedNuvioLibrary(slot);
    return nuvio.map((item) => ({
      id: item.content_id,
      type: item.content_type === "series" ? "series" : "movie",
      name: item.name,
      poster: item.poster || undefined,
      addedAt: item.added_at,
      imdbId: validTt(item.content_id),
    }));
  }
  return Array.from(read().values());
}

export function subscribeWatchlist(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

let aggregateIds: Set<string> = readAggregateCache();

function readAggregateCache(): Set<string> {
  migrateLegacy();
  try {
    const raw = localStorage.getItem(aggStoreKey());
    const baseSet = new Set<string>();
    if (raw) {
      const arr = JSON.parse(raw) as unknown;
      if (Array.isArray(arr)) {
        for (const v of arr) if (typeof v === "string") baseSet.add(v);
      }
    }
    if (isNuvioProviderActive()) {
      const slot = resolveNuvioProfileIndex();
      const nuvioItems = readCachedNuvioLibrary(slot);
      for (const it of nuvioItems) {
        if (it.content_id) baseSet.add(it.content_id);
      }
    }
    return baseSet;
  } catch {
    return new Set();
  }
}

function writeAggregateCache(set: Set<string>) {
  try {
    localStorage.setItem(aggStoreKey(), JSON.stringify(Array.from(set)));
  } catch {
    /* swallow */
  }
}

export function setWatchlistAggregate(ids: Iterable<string>): void {
  const next = new Set(ids);
  // Library refreshes publish here and watchlist subscribers refresh the library.
  // Do not turn an unchanged server response into another refresh cycle.
  if (next.size === aggregateIds.size && [...next].every((id) => aggregateIds.has(id))) return;
  aggregateIds = next;
  writeAggregateCache(aggregateIds);
  for (const s of subs) s();
}

export function clearWatchlistCache(profileOrSlot?: string | number): void {
  try {
    if (profileOrSlot != null) {
      localStorage.removeItem(`${AGG_KEY_PREFIX}${profileOrSlot}`);
    } else {
      localStorage.removeItem(LEGACY_AGG_KEY);
      localStorage.removeItem(aggStoreKey());
    }
  } catch {}
  aggregateIds = new Set();
  for (const s of subs) s();
}

/**
 * An account leaves this profile, and its titles with it. What was never on it is kept nowhere
 * else, so that stays. The same for all when it isn't known which the account has.
 */
export function keepOnlyHere(profileId: string, account: string | null): void {
  for (const key of [KEY_PREFIX + profileId, LEGACY_KEY]) {
    try {
      const unsaved = unsavedLists.get(key);
      const raw = localStorage.getItem(key);
      if (raw === null && !unsaved) continue;
      const listed = account === null ? new Set() : listedBy(key, account);
      const held = (unsaved ? [...unsaved.values()] : JSON.parse(raw!)) as (
        | string
        | { id?: unknown; imdbId?: unknown }
      )[];
      const left = held.filter((entry) =>
        typeof entry === "string"
          ? !listed.has(entry)
          : !listed.has(entry?.id) && !listed.has(entry?.imdbId),
      );
      if (left.length === 0) localStorage.removeItem(key);
      else if (!setItemWithRecovery(key, JSON.stringify(left)) && unsaved) {
        unsavedLists.set(key, new Map((left as LocalEntry[]).map((entry) => [entry.id, entry])));
        continue;
      }
      unsavedLists.delete(key);
    } catch {
      // It can't be read, so nobody knows what is in it: left as it is.
    }
  }
  for (const listener of subs) listener();
}

export function watchlistHas(id: string): boolean {
  if (isNuvioProviderActive()) {
    const slot = resolveNuvioProfileIndex();
    return isNuvioItemInLibrary(slot, id);
  }
  return readSnapshot().has(id) || aggregateIds.has(id);
}

export function watchlistAllIds(): string[] {
  const out = new Set<string>(read().keys());
  for (const id of aggregateIds) out.add(id);
  return Array.from(out);
}

export function addToWatchlist(input: string | WatchlistInput): void {
  const map = read();
  const entry = toEntry(input);
  map.set(entry.id, entry);
  pressedOnOwnList([entry.id], entry);
  write(map);
}

export function noteLocalImdbId(id: string, imdbId: string | null | undefined): void {
  const tt = validTt(imdbId);
  if (!tt || tt === id) return;
  const map = read();
  const e = map.get(id);
  if (!e || e.imdbId === tt) return;
  e.imdbId = tt;
  write(map);
}

export function evictWatchlistAggregate(ids: Iterable<string>): void {
  let changed = false;
  for (const id of ids) {
    if (aggregateIds.delete(id)) changed = true;
  }
  if (!changed) return;
  writeAggregateCache(aggregateIds);
  for (const s of subs) s();
}

export function removeFromWatchlist(id: string): void {
  const map = read();
  if (map.delete(id)) noteTakenOff(storeKey(), [id]);
  pressedOnOwnList([id], null);
  aggregateIds.delete(id);
  writeAggregateCache(aggregateIds);
  write(map);
}

/** Explicit local commit; callers decide when confirmed remote aggregate entries can be cleared. */
export function setLocalWatchlistAcknowledged(input: WatchlistInput, on: boolean): void {
  const key = storeKey();
  const raw = localStorage.getItem(key);
  const existing: unknown = raw == null ? [] : JSON.parse(raw);
  if (
    !Array.isArray(existing) ||
    !existing.every((entry) => typeof entry === "string" || (entry && typeof entry.id === "string"))
  )
    throw new Error("The saved watchlist could not be read.");
  const map = read();
  const gone: string[] = [];
  const both = [input.id, input.imdbId].filter((id): id is string => !!id);
  if (on) {
    const held = map.get(input.id);
    // Chosen here now, whichever device put it on before.
    const again = held && { ...held, putOn: undefined, syncedAt: Date.now() };
    map.set(input.id, again ?? toEntry(input));
  } else {
    for (const id of both) if (map.delete(id)) gone.push(id);
  }
  const payload = JSON.stringify([...map.values()]);
  noteBack(key, (id) => map.has(id));
  noteTakenOff(key, gone);
  durableSetItem(key, payload);
  if (localStorage.getItem(key) !== payload) throw new Error("The watchlist was not saved.");
  pressedOnOwnList(on ? [input.id] : both, on ? map.get(input.id)! : null);
  unsavedLists.delete(key);
  for (const listener of subs) listener();
}

export function clearWatchlistAggregate(input: WatchlistInput): void {
  const next = new Set(aggregateIds);
  next.delete(input.id);
  if (input.imdbId) next.delete(input.imdbId);
  localStorage.setItem(aggStoreKey(), JSON.stringify([...next]));
  aggregateIds = next;
  for (const listener of subs) listener();
}

export function removeFromWatchlistEntry(input: string | WatchlistInput): void {
  const map = read();
  const rawId = typeof input === "string" ? input : input.id;
  const rawImdb = typeof input === "string" ? null : (input.imdbId ?? null);
  const id = typeof rawId === "string" ? rawId.trim() : "";
  const imdb = typeof rawImdb === "string" ? rawImdb.trim() : null;
  if (!id) return;
  const targets = new Set<string>();
  targets.add(id);
  if (imdb) targets.add(imdb);
  noteTakenOff(
    storeKey(),
    [...targets].filter((t) => map.delete(t)),
  );
  pressedOnOwnList(targets, null);
  write(map);
  for (const t of targets) aggregateIds.delete(t);
  writeAggregateCache(aggregateIds);
  void syncWithTrakt(id, false);
  void syncWithSimkl(id, false);
  if (isNuvioProviderActive()) {
    void syncWithNuvio(input, false);
  } else {
    void syncWithStremio(input, false);
  }
}

/** Capture the Refract account before Library removals perform async provider writes. */
export function prepareRefractLibraryRemoval(input: WatchlistInput): () => void {
  const key = getRefractKey();
  if (!key || !refractEnabled() || !activeProfileIsPrimary()) return () => {};
  const profile = currentHarborProfileId();
  const isCurrent = () =>
    getRefractKey() === key &&
    refractEnabled() &&
    activeProfileIsPrimary() &&
    currentHarborProfileId() === profile;
  return () => {
    if (!isCurrent()) return;
    void syncRefractWatchlist(key, input, false, () => {
      if (!isCurrent()) throw new Error("The Refract account or profile changed.");
    }).catch(() => {});
  };
}

/**
 * Every name a title is kept under. The same film can be stored under two ID schemes (tmdb:…
 * locally, tt… on Stremio); both must go or the card survives the removal.
 */
function twinsOf(map: Map<string, LocalEntry>, id: string, imdb: string | null): Set<string> {
  const targets = new Set<string>([id]);
  if (imdb) targets.add(imdb);
  for (let pass = 0; pass < 3; pass++) {
    let grew = false;
    for (const [k, e] of map) {
      if (targets.has(k) || (e.imdbId != null && targets.has(e.imdbId))) {
        if (!targets.has(k)) {
          targets.add(k);
          grew = true;
        }
        if (e.imdbId != null && !targets.has(e.imdbId)) {
          targets.add(e.imdbId);
          grew = true;
        }
      }
    }
    if (!grew) break;
  }
  return targets;
}

/** What left with a removal at Stremio, whole: it comes back if it was put on again elsewhere. */
const leftBehind = new Map<string, LocalEntry>();

/** A device writes to Stremio and to the synced file right after each other, by one clock. */
const SAME_ACT_MS = 5 * 60_000;

/**
 * Whether it came on this list after Stremio last had it. Not when it came from another device
 * that put it on before that, or in the same act. Stremio's time can be hours later: watching a
 * title changes it as well.
 */
function putOnSince(entry: LocalEntry | undefined, { since, listed }: StremioRemoval): boolean {
  if (!entry || entry.addedAt < since) return false;
  return entry.putOn === undefined || entry.putOn > listed + SAME_ACT_MS;
}

/**
 * What the person took off at Stremio with another app leaves this list too. One that was put
 * on here since Stremio last had it stays: nobody can tell which of the two came first.
 */
export function takeOffWithStremio(
  removals: readonly StremioRemoval[],
  listed: ReadonlySet<string>,
): void {
  if (isNuvioProviderActive() || removals.length === 0) return;
  const store = storeKey();
  const map = read();
  const before = map.size;
  const gone: Record<string, TakenElsewhere> = {};
  for (const removal of removals) {
    const { id, at, since } = removal;
    const names = [...twinsOf(map, id, null)];
    // Stremio can have it under another name still.
    if (names.some((name) => listed.has(name) || putOnSince(map.get(name), removal))) continue;
    for (const name of names) {
      const entry = map.get(name);
      if (!entry) continue;
      leftBehind.set(`${store}|${name}`, entry);
      map.delete(name);
      if (at !== null) gone[name] = { at, since };
    }
  }
  if (map.size === before) return;
  noteTakenElsewhere(store, gone);
  write(map);
}

/**
 * What another device put on or took off the watchlist. Only kept here: that device told the
 * person's services itself, and this one never repeats it. `at` is when it did so; without it, or
 * with one that is still to come, nobody knows.
 */
export function placeSyncedWatchlist(input: WatchlistInput, on: boolean, at = 0): void {
  if (isNuvioProviderActive()) return;
  const map = read();
  if (map.has(input.id) === on) return;
  const left = leftBehind.get(`${storeKey()}|${input.id}`);
  if (on) {
    const now = Date.now();
    const { putOn: _, ...entry } = left ?? toEntry(input);
    const known = at > 0 && at < now ? { putOn: at } : {};
    map.set(input.id, { ...entry, addedAt: now, syncedAt: at || undefined, ...known });
  } else for (const name of twinsOf(map, input.id, input.imdbId ?? null)) map.delete(name);
  write(map);
}

/**
 * The same for the list `profile` has itself, while it uses the one of somebody else here. Nobody
 * sees it until that ends, and then it has to be up to date.
 */
export function placeInOwnWatchlist(
  profile: string,
  input: WatchlistInput,
  on: boolean,
  at: number,
): void {
  const key = ownWatchlistStore(profile);
  try {
    const held = rowsIn(key) as Array<string | LocalEntry> | null;
    // A list that can't be read stays as it is.
    if (!held) return;
    const idOf = (row: unknown) => (typeof row === "string" ? row : (row as LocalEntry | null)?.id);
    const imdbOf = (row: string | LocalEntry) => (typeof row === "string" ? null : row?.imdbId);
    const has = held.some((row) => idOf(row) === input.id);
    if (has === on) return;
    const next = on
      ? [...held, { ...toEntry(input), syncedAt: at || undefined }]
      : held.filter((row) => idOf(row) !== input.id && imdbOf(row) !== input.id);
    if (on) noteBack(key, (id) => id === input.id);
    writeRows(key, next);
  } catch {
    // A list that can't be read stays as it is.
  }
}

export function toggleWatchlist(input: string | WatchlistInput): boolean {
  const map = read();
  const id = typeof input === "string" ? input : input.id;
  const imdb = typeof input === "string" ? null : (input.imdbId ?? null);
  const has = map.has(id) || aggregateIds.has(id) || (!!imdb && aggregateIds.has(imdb));
  if (has) {
    const targets = [...twinsOf(map, id, imdb)];
    noteTakenOff(
      storeKey(),
      targets.filter((t) => map.delete(t)),
    );
    pressedOnOwnList(targets, null, true);
    for (const t of targets) aggregateIds.delete(t);
    writeAggregateCache(aggregateIds);
  } else {
    const entry = toEntry(input);
    map.set(id, entry);
    pressedOnOwnList([id], entry);
  }
  write(map);
  void syncWithTrakt(id, !has);
  void syncWithSimkl(id, !has);
  if (isNuvioProviderActive()) {
    void syncWithNuvio(input, !has);
  } else {
    void syncWithStremio(input, !has);
  }
  const refractKey = getRefractKey();
  if (refractKey && refractEnabled() && activeProfileIsPrimary()) {
    const profile = currentHarborProfileId();
    const target = typeof input === "string" ? { id } : input;
    void syncRefractWatchlist(refractKey, target, !has, () => {
      if (
        getRefractKey() !== refractKey ||
        !refractEnabled() ||
        !activeProfileIsPrimary() ||
        currentHarborProfileId() !== profile
      )
        throw new Error("The Refract account or profile changed.");
    }).catch(() => {});
  }
  return !has;
}

async function syncWithTrakt(metaId: string, added: boolean): Promise<void> {
  try {
    const r = stremioIdToTraktTarget(metaId);
    if (!r.ok) return;
    if (added) await traktAdd(r.target);
    else await traktRemove(r.target);
  } catch {
    /* swallow */
  }
}

async function syncWithSimkl(metaId: string, added: boolean): Promise<void> {
  try {
    if (!simklConnected()) return;
    const r = stremioIdToSimklTarget(metaId);
    if (!r.ok) return;
    if (added) await simklAdd(r.target);
    else await simklRemove(r.target);
  } catch {
    /* swallow */
  }
}

async function syncWithStremio(input: string | WatchlistInput, added: boolean): Promise<void> {
  if (isNuvioProviderActive()) return;
  const authKey = readActiveStremioAuthKey();
  if (!authKey) return;
  const id = typeof input === "string" ? input : input.id;
  const imdb = typeof input === "string" ? null : (input.imdbId ?? null);
  try {
    if (added) {
      const resolved = imdb ?? (await watchlistImdbId(id));
      const writeId = cloudWriteId(id, resolved, !!resolved);
      if (!writeId) {
        console.warn(`[watchlist] ${id} stays local only (${cloudReachOf(id, writeId)})`);
        return;
      }
      const meta =
        typeof input === "string"
          ? {}
          : { type: input.type, name: input.name, poster: input.poster };
      await bookmarkInCloud(authKey, writeId, true, meta);
      // The server id often differs from the local key (tt… vs tmdb:…);
      // without this the badge/button checks never see the added title.
      aggregateIds.add(writeId);
      writeAggregateCache(aggregateIds);
      for (const s of subs) s();
    } else {
      const forms = new Set<string>();
      const resolved = imdb ?? (await watchlistImdbId(id));
      const withImdb = cloudWriteId(id, resolved, !!resolved);
      const withMeta = cloudWriteId(id, resolved, false);
      if (withImdb) forms.add(withImdb);
      if (withMeta) forms.add(withMeta);
      if (ANIME_CLOUD_ID.test(id)) forms.add(id);
      for (const rid of forms) {
        await bookmarkInCloud(authKey, rid, false);
        aggregateIds.delete(rid);
      }
      writeAggregateCache(aggregateIds);
      for (const s of subs) s();
    }
  } catch (e) {
    console.warn("[watchlist] stremio sync failed", e);
  }
}

async function syncWithNuvio(input: string | WatchlistInput, added: boolean): Promise<void> {
  const slot = resolveNuvioProfileIndex();
  const rawId = typeof input === "string" ? input : input.id;
  const id = typeof rawId === "string" ? rawId.trim() : "";
  if (!id) return;

  const rawImdb = typeof input === "string" ? null : (input.imdbId ?? null);
  const imdb = typeof rawImdb === "string" && rawImdb.trim().length > 0 ? rawImdb.trim() : null;
  const type = typeof input === "string" ? inferType(input) : normalizeType(input.type, input.id);
  const name = typeof input === "string" ? "" : (input.name ?? "");
  const poster = typeof input === "string" ? null : (input.poster ?? null);
  const background = typeof input === "string" ? null : (input.background ?? null);
  const logo = typeof input === "string" ? null : (input.logo ?? null);
  const description = typeof input === "string" ? null : (input.description ?? null);
  const releaseInfo = typeof input === "string" ? null : (input.releaseInfo ?? null);
  const imdbRating =
    typeof input === "string"
      ? null
      : input.imdbRating != null
        ? parseFloat(String(input.imdbRating)) || null
        : null;
  const genres = typeof input !== "string" && Array.isArray(input.genres) ? input.genres : [];
  const posterShape = typeof input !== "string" && input.posterShape ? input.posterShape : "POSTER";

  try {
    if (added) {
      addNuvioLibraryItem(slot, {
        content_id: id,
        content_type: type,
        name,
        poster,
        poster_shape: posterShape,
        background,
        logo,
        description,
        release_info: releaseInfo,
        imdb_rating: imdbRating,
        genres,
        added_at: Date.now(),
      });
      aggregateIds.add(id);
      if (imdb) aggregateIds.add(imdb);
      writeAggregateCache(aggregateIds);
      for (const s of subs) s();
      void flushNuvioLibraryMutations(slot);
    } else {
      removeNuvioLibraryItem(slot, id, type);
      if (imdb && imdb !== id) {
        removeNuvioLibraryItem(slot, imdb, type);
      }
      aggregateIds.delete(id);
      if (imdb) aggregateIds.delete(imdb);
      writeAggregateCache(aggregateIds);
      for (const s of subs) s();
      void flushNuvioLibraryMutations(slot);
    }
  } catch (e) {
    console.warn("[watchlist] nuvio sync failed", e);
  }
}

export function useInWatchlist(
  id: string | undefined,
  altIds?: Array<string | null | undefined>,
): boolean {
  const candidates = useMemo(() => {
    const arr: string[] = [];
    if (id) arr.push(id);
    if (altIds) for (const a of altIds) if (a) arr.push(a);
    return arr;
  }, [id, altIds?.join("|")]);

  const check = () => {
    if (candidates.length === 0) return false;
    const local = readSnapshot();
    return candidates.some((c) => local.has(c) || aggregateIds.has(c));
  };

  const [has, setHas] = useState<boolean>(check);
  useEffect(() => {
    setHas(check());
    const tick = () => setHas(check());
    subs.add(tick);
    return () => {
      subs.delete(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidates.join("|")]);
  return has;
}

if (typeof window !== "undefined") {
  const currentToken = () =>
    isNuvioProviderActive() ? `nuvio-${resolveNuvioProfileIndex()}` : activeProfileId();

  let lastProfile = currentToken();
  const onProfileChange = () => {
    const p = currentToken();
    if (p === lastProfile) return;
    lastProfile = p;
    aggregateIds = readAggregateCache();
    for (const s of subs) s();
  };
  window.addEventListener("harbor:active-profile-changed", onProfileChange);
  window.addEventListener("harbor:profiles-updated", onProfileChange);
  window.addEventListener("harbor:nuvio-profile-changed", onProfileChange);
  window.addEventListener("harbor:nuvio-state-changed", onProfileChange);
  window.addEventListener("harbor:nuvio-library-changed", () => {
    aggregateIds = readAggregateCache();
    for (const s of subs) s();
  });
}
