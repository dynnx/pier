import type { ExternalCwSource } from "@/lib/stremio";
import { privateCwProfileId } from "./cw-profile";
import {
  getNuvioActiveSlot,
  isNuvioProviderActive as isNuvioMode,
  stremioProfileId,
} from "./active-profile-id";
import { setItemWithRecovery } from "./storage-recovery";

export const KEY = "harbor.resume";
export const PRIVATE_PREFIX = "harbor.resume.private.v1.";

let cachedNuvioAccountRaw: string | null = null;
let cachedNuvioAccountId = "anon";

function nuvioAccountId(): string {
  try {
    const raw =
      localStorage.getItem("harbor.nuvio.state.v1") ?? localStorage.getItem("harbor.nuvio.state");
    if (raw === cachedNuvioAccountRaw) return cachedNuvioAccountId;
    cachedNuvioAccountRaw = raw;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.session?.user?.id) {
        cachedNuvioAccountId = String(parsed.session.user.id);
        return cachedNuvioAccountId;
      }
    }
  } catch {}
  cachedNuvioAccountId = "anon";
  return "anon";
}

function effectiveOwner(ownerId?: string): string | undefined {
  if (ownerId && ownerId.startsWith("nuvio-")) return ownerId;
  if (isNuvioMode()) {
    return `nuvio-${getNuvioActiveSlot()}`;
  }
  return ownerId;
}

function resumeTargetKeys(rawOwner?: string): string[] {
  const eff = effectiveOwner(rawOwner);
  if (eff && eff.startsWith("nuvio-")) {
    const acc = nuvioAccountId();
    return [`${PRIVATE_PREFIX}${acc}.${eff}`];
  }
  if (eff) return [KEY, PRIVATE_PREFIX + eff];
  return [readKey()];
}

function readKey(ownerId?: string): string {
  const eff = effectiveOwner(ownerId);
  if (eff && eff.startsWith("nuvio-")) {
    const acc = nuvioAccountId();
    return `${PRIVATE_PREFIX}${acc}.${eff}`;
  }
  const profileId = privateCwProfileId();
  if (!profileId) return KEY;
  if (profileId.startsWith("nuvio-")) {
    const acc = nuvioAccountId();
    return `${PRIVATE_PREFIX}${acc}.${profileId}`;
  }
  return PRIVATE_PREFIX + profileId;
}

type Entry = {
  ms: number;
  t: number;
  s?: number;
  pct?: number;
  source?: ExternalCwSource;
  /** Whose Stremio sign-in brought it: it goes with that one. */
  account?: string;
};

function entryKey(id: string, season?: number, episode?: number): string {
  if (typeof season === "number" && typeof episode === "number") {
    return `${id}|s${season}e${episode}`;
  }
  return id;
}

const parsedResume = new Map<string, { raw: string | null; entries: Record<string, Entry> }>();

function readAll(key = readKey()): Record<string, Entry> {
  try {
    const raw = localStorage.getItem(key);
    const cached = parsedResume.get(key);
    if (cached && cached.raw === raw) return cached.entries;
    const entries = raw ? (JSON.parse(raw) as Record<string, Entry>) : {};
    parsedResume.set(key, { raw, entries });
    return entries;
  } catch {
    return {};
  }
}

/** False when the storage is full and nothing was written. */
function writeAll(all: Record<string, Entry>, key: string, acknowledged = false): boolean {
  try {
    const raw = JSON.stringify(all);
    // With full storage this makes room by dropping what can be fetched again.
    if (!setItemWithRecovery(key, raw)) throw new Error("storage is full");
    parsedResume.set(key, { raw, entries: all });
    return true;
  } catch (error) {
    parsedResume.delete(key);
    if (acknowledged) throw error;
    return false;
  } finally {
    // writeAll updates the cached source object in place. A previously
    // assembled shared+private view would otherwise retain its old winner
    // through later saves and even clears until an unrelated storage update.
    mergedResumeCache.clear();
  }
}

/**
 * Storage keys whose entries form the active profile's resume view.
 *
 * Nuvio accounts read their own slot only. A private profile (`cwPerProfile`
 * with a shared Stremio profile) keeps the private-only behavior. Otherwise the
 * shared store and the active profile's private store are merged: tracker
 * imports land in the shared store while a previous private-mode session may
 * have written progress privately, and either side can be the newer one.
 */
function mergedReadKeys(ownerId?: string): string[] {
  const eff = effectiveOwner(ownerId);
  if (eff && eff.startsWith("nuvio-")) {
    return [`${PRIVATE_PREFIX}${nuvioAccountId()}.${eff}`];
  }
  const privateId = privateCwProfileId();
  if (privateId) return [PRIVATE_PREFIX + privateId];
  const profileId = activeResumeProfileId(ownerId);
  return profileId ? [KEY, PRIVATE_PREFIX + profileId] : [KEY];
}

/** Active local profile id without pulling the settings/roster scope helpers in. */
let cachedProfileRosterRaw: string | null | undefined;
let cachedProfileRosterId = "";

function activeResumeProfileId(ownerId?: string): string {
  if (ownerId) return ownerId;
  try {
    const raw = localStorage.getItem("harbor.profiles.v1");
    if (raw === cachedProfileRosterRaw) return cachedProfileRosterId;
    const roster = JSON.parse(raw ?? "null") as {
      activeId?: string;
      profiles?: Array<{ id?: string; isPrimary?: boolean }>;
    } | null;
    cachedProfileRosterRaw = raw;
    cachedProfileRosterId =
      roster?.activeId ?? roster?.profiles?.find((profile) => profile?.isPrimary)?.id ?? "";
    return cachedProfileRosterId;
  } catch {
    // A transient storage failure must not pin a stale profile identity.
    cachedProfileRosterRaw = undefined;
    cachedProfileRosterId = "";
    return "";
  }
}

const mergedResumeCache = new Map<
  string,
  { sources: Record<string, Entry>[]; entries: Record<string, Entry> }
>();

function readAllMerged(ownerId?: string): Record<string, Entry> {
  const keys = mergedReadKeys(ownerId);
  if (keys.length === 1) return readAll(keys[0]);
  const cacheKey = keys.join("|");
  const sources = keys.map((key) => readAll(key));
  const cached = mergedResumeCache.get(cacheKey);
  // readAll returns a new object whenever the stored raw value changes, so
  // reference equality is enough to know the merged view is still valid.
  if (
    cached &&
    cached.sources.length === sources.length &&
    cached.sources.every((source, index) => source === sources[index])
  )
    return cached.entries;
  const entries: Record<string, Entry> = { ...sources[0] };
  for (const source of sources.slice(1)) {
    for (const [key, entry] of Object.entries(source)) {
      const held = entries[key];
      // The `source` field rides on the winning entry, so an import cannot
      // borrow ownership from a newer local playback entry or vice versa.
      if (!held || entry.t > held.t) entries[key] = entry;
    }
  }
  mergedResumeCache.set(cacheKey, { sources, entries });
  return entries;
}

/** False when the place was not kept anywhere it is read from: the storage is full. */
export function saveResumeMs(
  id: string,
  ms: number,
  season?: number,
  episode?: number,
  displaySeason?: number,
  pct?: number,
  source?: ExternalCwSource,
  ownerId?: string,
  atTimestamp?: number,
  // False for what this person watched on another device: the others here watched nothing.
  shared = true,
): boolean {
  if (!Number.isFinite(ms) || ms < 0) return true;
  if (typeof season === "number" && typeof episode === "number") {
    if (season < 0 || episode < 1) return true;
  }
  const s = typeof displaySeason === "number" && displaySeason >= 1 ? displaySeason : undefined;
  const p = pct !== undefined && Number.isFinite(pct) && pct >= 0 && pct <= 1 ? pct : undefined;
  const entry: Entry = {
    ms,
    t: atTimestamp && atTimestamp > 0 ? atTimestamp : Date.now(),
    ...(s !== undefined ? { s } : {}),
    ...(p !== undefined ? { pct: p } : {}),
    ...(source !== undefined ? { source } : {}),
  };
  // Imported/cloud progress never establishes a profile's playback ownership.
  const eff = effectiveOwner(ownerId);
  const targetKeys: string[] = [];
  if (eff && eff.startsWith("nuvio-")) {
    const acc = nuvioAccountId();
    targetKeys.push(`${PRIVATE_PREFIX}${acc}.${eff}`);
  } else if (eff) {
    if (shared) targetKeys.push(KEY);
    targetKeys.push(PRIVATE_PREFIX + eff);
  } else {
    targetKeys.push(KEY);
  }
  const readFrom = mergedReadKeys(ownerId);
  let kept = false;
  for (const key of targetKeys) {
    const all = readAll(key);
    all[entryKey(id, season, episode)] = entry;
    if (writeAll(all, key) && readFrom.includes(key)) kept = true;
  }
  return kept;
}

/** Places from an account: of a tracker with its `source`, without one of Stremio. */
export function saveResumeBatch(
  entries: {
    id: string;
    ms: number;
    season?: number;
    episode?: number;
    t?: number;
    pct?: number;
    source?: ExternalCwSource;
  }[],
  ownerId?: string,
): void {
  if (entries.length === 0) return;
  const eff = effectiveOwner(ownerId);
  const key = eff && eff.startsWith("nuvio-") ? `${PRIVATE_PREFIX}${nuvioAccountId()}.${eff}` : KEY;
  const all = readAll(key);
  const now = Date.now();
  const account = (key === KEY && stremioProfileId()) || undefined;
  for (const e of entries) {
    if (!Number.isFinite(e.ms) || e.ms < 0) continue;
    if (typeof e.season === "number" && typeof e.episode === "number") {
      if (e.season < 0 || e.episode < 1) continue;
    }
    const p =
      e.pct !== undefined && Number.isFinite(e.pct) && e.pct >= 0 && e.pct <= 1 ? e.pct : undefined;
    all[entryKey(e.id, e.season, e.episode)] = {
      ms: e.ms,
      t: e.t ?? now,
      ...(p !== undefined ? { pct: p } : {}),
      ...(e.source !== undefined ? { source: e.source } : account ? { account } : {}),
    };
  }
  writeAll(all, key);
}

export function readResumeMs(
  id: string,
  season?: number,
  episode?: number,
  ownerId?: string,
): number {
  const all = readAllMerged(ownerId);
  return all[entryKey(id, season, episode)]?.ms ?? 0;
}

export function readResumeEntry(
  id: string,
  season?: number,
  episode?: number,
  ownerId?: string,
): { ms: number; t: number; s?: number; pct?: number; source?: ExternalCwSource } | null {
  const all = readAllMerged(ownerId);
  const e = all[entryKey(id, season, episode)];
  return e
    ? {
        ms: e.ms,
        t: e.t,
        ...(e.s !== undefined ? { s: e.s } : {}),
        ...(e.pct !== undefined ? { pct: e.pct } : {}),
        ...(e.source !== undefined ? { source: e.source } : {}),
      }
    : null;
}

/** One synchronous episode scan reads its profile and storage snapshot once. */
export function createResumeReader(ownerId?: string) {
  const entries = { ...readAllMerged(ownerId) };
  return (id: string, season?: number, episode?: number): ReturnType<typeof readResumeEntry> => {
    const entry = entries[entryKey(id, season, episode)];
    return entry ? { ...entry } : null;
  };
}

export function readResumeSource(
  id: string,
  season?: number,
  episode?: number,
  ownerId?: string,
): ExternalCwSource | undefined {
  return readAllMerged(ownerId)[entryKey(id, season, episode)]?.source;
}

export function clearAllNuvioResume(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith("harbor.resume.private.v1.nuvio-") || key.includes(".nuvio-"))) {
        toRemove.push(key);
      }
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
      parsedResume.delete(k);
    }
  } catch {
  } finally {
    mergedResumeCache.clear();
  }
}

/**
 * `others`: more people keep places in the store for all, so only this one's go there, and the ones
 * its Stremio account brought.
 */
export function clearAllResumeForProfile(profileId?: string, others = false): void {
  try {
    if (profileId && others) {
      const mine = readAll(PRIVATE_PREFIX + profileId);
      const all = Object.entries(readAll(KEY));
      const left = all.filter(
        ([key, { t, ms, account }]) =>
          account !== profileId && (mine[key]?.t !== t || mine[key].ms !== ms),
      );
      if (left.length < all.length) writeAll(Object.fromEntries(left), KEY);
    }
    if (profileId) {
      const k = `${PRIVATE_PREFIX}${profileId}`;
      localStorage.removeItem(k);
      parsedResume.delete(k);
    }
    if (!others) {
      localStorage.removeItem(KEY);
      parsedResume.delete(KEY);
    }
  } catch {
  } finally {
    mergedResumeCache.clear();
  }
}

export function clearResume(
  id: string,
  season?: number,
  episode?: number,
  ownerOrOptions?: string | { acknowledged?: boolean; ownerId?: string },
): void {
  const rawOwner = typeof ownerOrOptions === "string" ? ownerOrOptions : ownerOrOptions?.ownerId;
  const acknowledged = typeof ownerOrOptions === "object" && ownerOrOptions?.acknowledged === true;
  for (const key of resumeTargetKeys(rawOwner)) {
    const all = readAll(key);
    if (typeof season === "number" && typeof episode === "number") {
      delete all[entryKey(id, season, episode)];
    } else {
      delete all[id];
      const prefix = `${id}|`;
      for (const k of Object.keys(all)) {
        if (k.startsWith(prefix)) delete all[k];
      }
    }
    writeAll(all, key, acknowledged);
  }
}

/** Clear many cloud-resume rows with one write per storage key. */
export function clearResumeBatch(
  entries: Array<{ id: string; season?: number | null; episode?: number | null }>,
  ownerId?: string,
): void {
  if (entries.length === 0) return;
  for (const key of resumeTargetKeys(ownerId)) {
    const all = readAll(key);
    let touched = false;
    for (const { id, season, episode } of entries) {
      if (!id) continue;
      if (typeof season === "number" && typeof episode === "number") {
        const coordinate = entryKey(id, season, episode);
        if (!(coordinate in all)) continue;
        delete all[coordinate];
        touched = true;
        continue;
      }
      if (id in all) {
        delete all[id];
        touched = true;
      }
      const prefix = `${id}|`;
      for (const k of Object.keys(all)) {
        if (!k.startsWith(prefix)) continue;
        delete all[k];
        touched = true;
      }
    }
    if (touched) writeAll(all, key);
  }
}

export function lastPlayedEpisode(seriesId: string): {
  season: number;
  episode: number;
  ms: number;
  t: number;
  displaySeason?: number;
  pct?: number;
  source?: ExternalCwSource;
} | null {
  const all = readAllMerged();
  const prefix = `${seriesId}|s`;
  let best: {
    season: number;
    episode: number;
    ms: number;
    t: number;
    displaySeason?: number;
    pct?: number;
    source?: ExternalCwSource;
  } | null = null;
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith(prefix)) continue;
    const m = key.match(/\|s(\d+)e(\d+)$/);
    if (!m) continue;
    const season = parseInt(m[1], 10);
    const episode = parseInt(m[2], 10);
    if (season < 1 || episode < 1) continue;
    if (!best || value.t > best.t) {
      best = {
        season,
        episode,
        ms: value.ms,
        t: value.t,
        displaySeason: value.s,
        pct: value.pct,
        source: value.source,
      };
    }
  }
  return best;
}
