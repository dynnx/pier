import { useMemo, useSyncExternalStore } from "react";
import { isRestoredKept } from "@/lib/restored-roster";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import {
  IPTV_CREDENTIALS_KEY,
  IPTV_PLAYLISTS_COPY_KEY,
  getSecret,
  getSecretsWriteStatus,
  secretsDurable,
  secretsInNativeStore,
  secretsSettled,
  setSecret,
  subscribeSecretsDurable,
  subscribeSecretsSettled,
  subscribeSecretsWriteStatus,
} from "@/lib/secret-store";
import {
  hasPlaintextCredentials,
  joinCredentials,
  parseCredentials,
  serializeCredentials,
  splitCredentials,
} from "./playlist-credentials";
import { enabledPlaylists, playlistIdOf } from "./playlist-sources";

export type StoredPlaylist = {
  id: string;
  name: string;
  url: string;
  epgUrl?: string;
  kind?: "m3u" | "xtream" | "epg";
  xtream?: { server: string; username: string; password: string };
  /** Set once an M3U fetch has looked for a guide URL in the playlist header. */
  epgHeaderChecked?: boolean;
  /** Off when false: kept in the list, but left out of Live TV. Missing means on. */
  enabled?: boolean;
  /** Sent to this provider in place of Harbor's own. */
  userAgent?: string;
};

const STORAGE_KEY = "harbor.iptv.playlists.v1";
// Set while lists were saved without those that were lost, because secrets.json could not be read yet.
const LOST_KEY = "pier.iptv.playlists.lost";

let migrated = false;
let hydrated = false;
let cache: StoredPlaylist[] = [];
let cacheSignature = "";
let subscribed = false;
// No list was there, or none that can be read. An emptied one is still there, so this one was lost.
let lost = false;
const subs = new Set<() => void>();

function notify(): void {
  for (const fn of subs) fn();
}

function ensureMigrated(): void {
  if (!migrated) migrateLegacyPlaylists();
}

/**
 * Moves playlists out of the settings blob (harbor.settings.*) into their own
 * key. Runs once per session. Legacy lists are merged from every settings blob
 * (deduped by id, stored entries win) and the legacy field is stripped only
 * after the dedicated key has been persisted, so a failed write never destroys
 * the only surviving copy.
 */
export function migrateLegacyPlaylists(): void {
  if (migrated) return;
  migrated = true;
  try {
    if (localStorage.getItem(STORAGE_KEY) != null) return;
  } catch {
    return;
  }
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const key of ["harbor.settings.shared", "harbor.settings"]) {
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push(key);
    }
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("harbor.settings.") && !seen.has(key)) {
        seen.add(key);
        candidates.push(key);
      }
    }
  } catch {
    /* localStorage enumeration is best-effort */
  }
  const merged = new Map<string, StoredPlaylist>();
  const dirty: Array<{ key: string; obj: Record<string, unknown> }> = [];
  for (const key of candidates) {
    let blob: unknown;
    try {
      blob = JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
      continue;
    }
    if (!blob || typeof blob !== "object") continue;
    const obj = blob as Record<string, unknown>;
    if (!("iptvPlaylists" in obj)) continue;
    if (Array.isArray(obj.iptvPlaylists)) {
      for (const entry of obj.iptvPlaylists as StoredPlaylist[]) {
        if (entry && typeof entry.id === "string" && !merged.has(entry.id)) {
          merged.set(entry.id, entry);
        }
      }
    }
    dirty.push({ key, obj });
  }
  if (merged.size === 0) return;
  const lists = [...merged.values()];
  const json = JSON.stringify(lists);
  try {
    if (!setItemWithRecovery(STORAGE_KEY, json)) return;
  } catch {
    return;
  }
  cache = lists;
  // Strip the legacy field only now that the dedicated key is persisted, so the
  // playlists no longer export under Settings.
  for (const { key, obj } of dirty) {
    try {
      delete obj.iptvPlaylists;
      localStorage.setItem(key, JSON.stringify(obj));
    } catch {
      /* best-effort */
    }
  }
}

/**
 * Adopts a stranded legacy iptvPlaylists array into the dedicated store key,
 * merging with anything already stored (stored entries win). Returns whether
 * the result was persisted; callers should only drop the legacy field on true.
 */
export function adoptLegacyPlaylists(legacy: StoredPlaylist[]): boolean {
  if (!Array.isArray(legacy) || legacy.length === 0) return true;
  const merged = new Map<string, StoredPlaylist>();
  for (const entry of cache) merged.set(entry.id, entry);
  for (const entry of legacy) {
    if (entry && typeof entry.id === "string" && !merged.has(entry.id)) {
      merged.set(entry.id, entry);
    }
  }
  return writePlaylists([...merged.values()]);
}

export function readPlaylists(): StoredPlaylist[] {
  hydrated = true;
  ensureMigrated();
  ensureSubscribed();
  try {
    const held = readRaw();
    lost = !held || isMarkedLost();
    if (bringBack()) return cache;
    if (!held) return [];
    const { raw, lists } = held;
    const credRaw = getSecret(IPTV_CREDENTIALS_KEY);
    const signature = `${credRaw ?? ""}\n${raw}`;
    if (signature !== cacheSignature) {
      cache = joinCredentials(lists, parseCredentials(credRaw));
      cacheSignature = signature;
    }
    if (canHoldCredentials() && hasPlaintextCredentials(lists)) {
      persistLists(cache);
    }
    return cache;
  } catch {
    return [];
  }
}

/** What is stored, or null when nothing is there or it can't be read. */
function readRaw(): { raw: string; lists: StoredPlaylist[] } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const lists: unknown = raw === null ? null : JSON.parse(raw);
    return raw !== null && Array.isArray(lists) ? { raw, lists: wholeEntries(lists) } : null;
  } catch {
    return null;
  }
}

/** One damaged entry must not take the others with it. */
function wholeEntries(lists: unknown[]): StoredPlaylist[] {
  return (lists as (StoredPlaylist | null)[]).filter(
    (one): one is StoredPlaylist =>
      typeof one?.url === "string" &&
      (one.epgUrl == null || typeof one.epgUrl === "string") &&
      (one.xtream == null || typeof one.xtream.server === "string"),
  );
}

function isMarkedLost(): boolean {
  return localStorage.getItem(LOST_KEY) !== null;
}

/** secrets.json was not read yet, or could not be. In a browser there is none. */
function isCopyClosed(): boolean {
  return !secretsSettled() || (!secretsInNativeStore() && "__TAURI_INTERNALS__" in globalThis);
}

/** Puts lost lists back from the copy beside the logins, together with what was added since. */
function bringBack(): boolean {
  if (!lost || isCopyClosed()) return false;
  lost = false;
  let copy: unknown = null;
  try {
    copy = secretsInNativeStore() ? JSON.parse(getSecret(IPTV_PLAYLISTS_COPY_KEY) ?? "null") : null;
  } catch {
    // Without a copy there is nothing to put back.
  }
  const kept = Array.isArray(copy) ? wholeEntries(copy) : [];
  if (kept.length === 0) {
    localStorage.removeItem(LOST_KEY);
    return false;
  }
  const added = readStoredLists() ?? [];
  persistLists([...kept, ...added.filter((one) => !kept.some((old) => isSameList(old, one)))]);
  return true;
}

/** The same one, or typed in again with nothing new in it. Twice there is better than gone. */
function isSameList(old: StoredPlaylist, one: StoredPlaylist): boolean {
  if (one.id && one.id === old.id) return true;
  // A list of only a guide has no address of its own, nor has one whose login is not known.
  if (!one.url && !(one.kind === "epg" && one.epgUrl)) return false;
  return (
    one.url === old.url &&
    one.name === old.name &&
    (one.kind ?? "m3u") === (old.kind ?? "m3u") &&
    (!one.epgUrl || one.epgUrl === old.epgUrl) &&
    (!one.userAgent || one.userAgent === old.userAgent)
  );
}

/** Beside the logins, where the passwords in the addresses are kept anyway; never in a browser. */
function keepCopy(playlists: StoredPlaylist[]): void {
  if (!canHoldCredentials() || !secretsInNativeStore() || isRestoredKept(STORAGE_KEY)) return;
  if (playlists.length === 0 && getSecret(IPTV_PLAYLISTS_COPY_KEY) === null) return;
  setSecret(IPTV_PLAYLISTS_COPY_KEY, JSON.stringify(playlists));
}

// Logins go to the secret store only once it is settled and writing; until then the list keeps them so no write loses the only copy.
function canHoldCredentials(): boolean {
  return secretsSettled() && getSecretsWriteStatus().ok;
}

function persistLists(playlists: StoredPlaylist[]): boolean {
  cache = playlists;
  let json = JSON.stringify(playlists);
  if (canHoldCredentials()) {
    const credRaw = getSecret(IPTV_CREDENTIALS_KEY);
    const { stripped, credentials } = splitCredentials(playlists, parseCredentials(credRaw));
    // Emptied by hand, it stays as an empty one: a missing one was lost, see tv-link/lost.ts.
    const nextCredRaw = serializeCredentials(credentials) ?? (credRaw === null ? null : "{}");
    if (nextCredRaw !== credRaw) setSecret(IPTV_CREDENTIALS_KEY, nextCredRaw);
    // The list keeps its plaintext until secrets.json holds the logins; the durable notification re-persists it.
    json = JSON.stringify(secretsDurable() ? stripped : playlists);
    cacheSignature = `${nextCredRaw ?? ""}\n${json}`;
  } else {
    cacheSignature = `${getSecret(IPTV_CREDENTIALS_KEY) ?? ""}\n${json}`;
  }
  try {
    if (lost && "__TAURI_INTERNALS__" in globalThis) localStorage.setItem(LOST_KEY, "1");
    if (localStorage.getItem(STORAGE_KEY) !== json && !setItemWithRecovery(STORAGE_KEY, json))
      return false;
    if (!lost) {
      if (isMarkedLost()) localStorage.removeItem(LOST_KEY);
      keepCopy(playlists);
    }
    return true;
  } catch (e) {
    console.warn("[playlists] storage write failed", e);
    return false;
  }
}

// Settling, each change of secrets.json write health and each completed write re-store the list, moving logins in or out.
function ensureSubscribed(): void {
  if (subscribed) return;
  subscribed = true;
  let writable = canHoldCredentials();
  const resync = () => {
    writable = canHoldCredentials();
    if (!hydrated) return;
    try {
      if (!bringBack()) saveAgain();
    } catch (e) {
      // The start waits for this.
      console.warn("[playlists] could not be stored again", e);
    }
    notify();
  };
  if (!secretsSettled()) subscribeSecretsSettled(resync);
  subscribeSecretsWriteStatus(() => {
    if (canHoldCredentials() !== writable) resync();
  });
  subscribeSecretsDurable(() => {
    if (!hydrated) return;
    const held = readRaw();
    if (held && hasPlaintextCredentials(held.lists)) saveAgain();
  });
}

/** Only a person empties a list: with nothing stored and nothing in memory, nothing is written. */
function saveAgain(): void {
  const lists = readStoredLists();
  if (lists) persistLists(lists);
}

function readStoredLists(): StoredPlaylist[] | null {
  const held = readRaw();
  if (!held) return cache.length > 0 ? cache : null;
  return joinCredentials(held.lists, parseCredentials(getSecret(IPTV_CREDENTIALS_KEY)));
}

/**
 * Remembers the guide URL declared in an M3U header. The checked flag keeps a
 * header-less list from being re-downloaded on every launch just to look again.
 */
export function recordM3uEpgDiscovery(id: string, epgUrl: string | null): void {
  const lists = readPlaylists();
  let changed = false;
  const next = lists.map((entry) => {
    if (entry.id !== id || (entry.kind ?? "m3u") !== "m3u") return entry;
    const nextEpgUrl = entry.epgUrl || epgUrl || undefined;
    if (entry.epgHeaderChecked && nextEpgUrl === entry.epgUrl) return entry;
    changed = true;
    return { ...entry, epgUrl: nextEpgUrl, epgHeaderChecked: true };
  });
  if (changed) writePlaylists(next);
}

export function writePlaylists(playlists: StoredPlaylist[]): boolean {
  hydrated = true;
  ensureSubscribed();
  if (isCopyClosed() && (!readRaw() || isMarkedLost())) lost = true;
  const persisted = persistLists(playlists);
  if (!persisted) {
    console.warn(`[playlists] storage is full; not persisted (${playlists.length} playlists)`);
  }
  notify();
  return persisted;
}

/** Switches one playlist on or off. Its channels, favorites and settings are kept. */
export function setPlaylistEnabled(id: string, on: boolean): boolean {
  const lists = readPlaylists();
  if (!lists.some((entry) => entry.id === id)) return false;
  return writePlaylists(
    lists.map((entry) => {
      if (entry.id !== id) return entry;
      const { enabled: _was, ...rest } = entry;
      return on ? rest : { ...rest, enabled: false };
    }),
  );
}

export function readEnabledPlaylists(): StoredPlaylist[] {
  return enabledPlaylists(readPlaylists());
}

/** The User-Agent set for the playlist a channel belongs to. */
export function userAgentForChannel(channelId: string): string | undefined {
  const id = playlistIdOf(channelId);
  return cache.find((entry) => entry.id === id)?.userAgent || undefined;
}

export function subscribePlaylists(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

// Hydrate the module cache at import time so usePlaylists() consumers render the
// stored playlists without depending on a one-time migration flag being tripped.
readPlaylists();

export function usePlaylists(): StoredPlaylist[] {
  return useSyncExternalStore(
    subscribePlaylists,
    () => cache,
    () => cache,
  );
}

/** Only the playlists that are switched on. */
export function useEnabledPlaylists(): StoredPlaylist[] {
  const playlists = usePlaylists();
  return useMemo(() => enabledPlaylists(playlists), [playlists]);
}
