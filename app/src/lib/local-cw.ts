import { cwProfileScope, privateCwProfileId } from "./cw-profile";
import { isNuvioProviderActive, getNuvioActiveSlot } from "./active-profile-id";
import { syncDurableStore } from "./durable-store";
import { setItemWithRecovery } from "./storage-recovery";
import { noteBack, noteTakenOff, takenOffIn } from "./taken-off";
import { accountOfTwo } from "./tv-link/borrowed";
import { noteNuvioCleared } from "./tv-link/cleared";
import { configuredWatchedThresholdForId } from "./watched-threshold";

const KEY_PREFIX = "harbor.localcw.v1.";
const PRIVATE_PREFIX = "harbor.localcw.private.v1.";
const LEGACY_KEY = "harbor.localcw.v1";
const PROFILES_KEY = "harbor.profiles.v1";
/** Newer places push the oldest out beyond this many. */
export const LOCAL_CW_MAX = 60;
const FINISHED_RATIO = 0.92;

export type LocalCwEntry = {
  id: string;
  type: "movie" | "series";
  name: string;
  poster?: string;
  background?: string;
  isAnime?: boolean;
  source?: "library" | "local";
  external?: "nuvio" | "stremio" | string;
  season?: number;
  episode?: number;
  videoId?: string;
  positionMs: number;
  durationMs: number;
  t: number;
  /** Nuvio content-level watched timestamp this card was advanced for. */
  serverWatchedAt?: number;
  /**
   * Copied from an account that somebody else here is signed in to as well, so nobody knows who
   * watched it. `own`: where this person themselves was, if they watched it. An entry without
   * this counts as their own.
   */
  fromShared?: { own: LocalCwEntry | null };
};

/** Where the person themselves was, or null when all there is came from an account of two. */
const ownPlace = (entry: LocalCwEntry | undefined): LocalCwEntry | null =>
  entry?.fromShared ? entry.fromShared.own : (entry ?? null);

const CLOUD_ID = /^(?:tt\d|kitsu:|mal:|anilist:|anidb:|tmdb:)/;

/**
 * Entries written before the source field existed are classified the same way
 * new playback entries are, instead of defaulting every old item to "local".
 */
export function localCwSource(entry: Pick<LocalCwEntry, "id" | "source">): "library" | "local" {
  return entry.source ?? (CLOUD_ID.test(entry.id) ? "library" : "local");
}

export function localCwSourceEnabled(
  entry: Pick<LocalCwEntry, "id" | "source">,
  sources: { library: boolean; local: boolean },
): boolean {
  return localCwSource(entry) === "library" ? sources.library : sources.local;
}

const subs = new Set<() => void>();
let version = 0;
const cache = new Map<string, Record<string, LocalCwEntry>>();

function nuvioAccountId(): string {
  try {
    const raw =
      localStorage.getItem("harbor.nuvio.state.v1") ?? localStorage.getItem("harbor.nuvio.state");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.session?.user?.id) return String(parsed.session.user.id);
    }
  } catch {}
  return "anon";
}

function isNuvioMode(): boolean {
  return isNuvioProviderActive();
}

function effectiveOwner(ownerId?: string): string | undefined {
  if (ownerId && ownerId.startsWith("nuvio-")) return ownerId;
  if (isNuvioProviderActive()) {
    return `nuvio-${getNuvioActiveSlot()}`;
  }
  return ownerId;
}

function primaryProfileId(): string {
  try {
    if (isNuvioMode()) {
      return cwProfileScope().sharedId;
    }
    const raw = localStorage.getItem(PROFILES_KEY);
    const s = raw
      ? (JSON.parse(raw) as { profiles?: Array<{ id?: string; isPrimary?: boolean }> })
      : null;
    const primary = s?.profiles?.find((p) => p?.isPrimary);
    return (primary && typeof primary.id === "string" && primary.id) || cwProfileScope().sharedId;
  } catch {
    return cwProfileScope().sharedId;
  }
}

function storeKey(privateOnly = false, ownerId?: string): string {
  const eff = effectiveOwner(ownerId);
  if (isNuvioProviderActive() || (eff && eff.startsWith("nuvio-"))) {
    const acc = nuvioAccountId();
    const pid = eff || `nuvio-${getNuvioActiveSlot()}`;
    return `${KEY_PREFIX}${acc}.${pid}`;
  }
  const scope = cwProfileScope(ownerId);
  if (scope.profileId.startsWith("nuvio-")) {
    const acc = nuvioAccountId();
    return `${KEY_PREFIX}${acc}.${scope.profileId}`;
  }
  if (privateOnly) return PRIVATE_PREFIX + scope.profileId;
  const id = scope.sharedId;
  return id ? KEY_PREFIX + id : LEGACY_KEY;
}

/**
 * The stores that are only this person's. Whoever uses the account of another one here also keeps
 * their own shared store up to date, so nothing is missing the day they have an account again.
 */
function ownKeys(ownerId?: string): string[] {
  const { profileId, sharedId } = cwProfileScope(ownerId);
  if (!profileId || profileId.startsWith("nuvio-")) return [];
  return [PRIVATE_PREFIX + profileId, ...(sharedId === profileId ? [] : [KEY_PREFIX + profileId])];
}

/** Whether this person uses the account, and so the shared store, of another one here. */
const borrowsShared = (ownerId?: string): boolean => ownKeys(ownerId).length > 1;

function migrateLegacy(): void {
  if (isNuvioMode()) return;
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

function readAll(key: string): Record<string, LocalCwEntry> {
  const cached = cache.get(key);
  if (cached) return cached;
  migrateLegacy();
  let next: Record<string, LocalCwEntry>;
  try {
    const raw = localStorage.getItem(key);
    const held: unknown = JSON.parse(raw ?? "{}");
    // Damaged text can still be read as something else, such as null.
    next =
      held && typeof held === "object" && !Array.isArray(held)
        ? (held as Record<string, LocalCwEntry>)
        : {};
  } catch {
    next = {};
  }
  cache.set(key, next);
  return next;
}

/**
 * What one person sees of a store. With the account of somebody else that is their list, without
 * what this person took off since, and with where this person is, if they watched it later.
 */
function seenBy(privateOnly: boolean, ownerId?: string): Record<string, LocalCwEntry> {
  const shared = readAll(storeKey(privateOnly, ownerId));
  if (privateOnly || !borrowsShared(ownerId)) {
    // Once nobody else here has the account, what it said without a name is not this person's.
    if (!Object.values(shared).some((entry) => entry?.fromShared) || accountOfTwo()) return shared;
    return Object.fromEntries(
      Object.entries(shared).flatMap(([id, entry]) => {
        const own = ownPlace(entry);
        return own ? [[id, own]] : [];
      }),
    );
  }
  const [mine] = ownKeys(ownerId);
  const off = takenOffIn(mine);
  const all = Object.fromEntries(
    Object.entries(shared).filter(([id, entry]) => !(off[id] >= entry.t)),
  );
  for (const [id, entry] of Object.entries(readAll(mine)))
    if (!all[id] || entry.t > all[id].t) all[id] = entry;
  return all;
}

/** Where the places of this profile are kept. */
export const localCwStore = (privateOnly = !!privateCwProfileId(), ownerId?: string): string =>
  storeKey(privateOnly, ownerId);

function writeAll(
  key: string,
  all: Record<string, LocalCwEntry>,
  acknowledged = false,
  // What goes without anyone having taken it off. A finished film is not one of these.
  nobodys: readonly string[] = [],
  // When it was taken off, if that was not just now.
  at?: number,
): void {
  const previous = cache.get(key);
  // Noted first: were the app closed in between, a title that is still here cancels its note.
  noteBack(key, (id) => !!ownPlace(all[id]) || !!ownPlace(previous?.[id]));
  noteTakenOff(
    key,
    Object.keys(previous ?? {}).filter(
      (id) =>
        !nobodys.includes(id) &&
        (!(id in all) || (!!ownPlace(previous![id]) && !ownPlace(all[id]))),
    ),
    at === undefined ? undefined : Math.min(at, Date.now()),
  );
  try {
    // With full storage this makes room by dropping what can be fetched again.
    if (!setItemWithRecovery(key, JSON.stringify(all))) throw new Error("storage is full");
  } catch (error) {
    if (acknowledged) {
      if (previous) cache.set(key, previous);
      else cache.delete(key);
      throw new Error("Could not save the change. Check available storage and try again.", {
        cause: error,
      });
    }
    cache.delete(key);
    return;
  }
  cache.set(key, all);
}

function emit(): void {
  version += 1;
  for (const fn of subs) fn();
}

/**
 * From where a place is no longer kept. A higher limit the person chose moves it up. A lower one
 * only hides the title: letting the place go would tell the other devices it was taken off.
 */
export function finishedRatio(
  entry: Pick<LocalCwEntry, "id" | "isAnime">,
  own = FINISHED_RATIO,
): number {
  const chosen = configuredWatchedThresholdForId(entry.id, entry.isAnime);
  return chosen === null ? own : Math.max(own, chosen / 100);
}

function applyEntry(all: Record<string, LocalCwEntry>, entry: LocalCwEntry): boolean {
  const finished =
    entry.durationMs > 0 && entry.positionMs / entry.durationMs >= finishedRatio(entry);
  if (finished && entry.type === "movie") {
    if (!(entry.id in all)) return false;
    delete all[entry.id];
    return true;
  }
  all[entry.id] = entry;
  return true;
}

/** Makes room for newer places, and says which ones had to go. */
function capEntries(all: Record<string, LocalCwEntry>): string[] {
  const ids = Object.keys(all);
  if (ids.length <= LOCAL_CW_MAX) return [];
  ids.sort((a, b) => all[a].t - all[b].t);
  const pushedOut = ids.slice(0, ids.length - LOCAL_CW_MAX);
  for (const id of pushedOut) delete all[id];
  return pushedOut;
}

function saveEntry(key: string, entry: LocalCwEntry, byAccount: boolean, synced: boolean): void {
  const all = { ...readAll(key) };
  const held = all[entry.id];
  // The account has its own again, but it is still from when somebody else had it too.
  if (byAccount && !entry.fromShared && held?.fromShared && held.t >= entry.t) return;
  if (!applyEntry(all, entry)) return;
  const own = ownPlace(held);
  if (entry.fromShared) {
    if (all[entry.id]) all[entry.id] = { ...entry, fromShared: { own } };
    else if (own) {
      // Somebody finished it. That doesn't end where this person is.
      if (held === own) return;
      all[entry.id] = own;
    }
  } else if (held?.fromShared && held.t > entry.t) {
    // The account is further on. That stays in sight.
    all[entry.id] = { ...held, fromShared: { own: ownPlace(all[entry.id]) } };
  }
  const pushedOut = capEntries(all);
  // A film that was finished goes from the moment it was: it may have been finished elsewhere.
  writeAll(key, all, false, byAccount || synced ? [...pushedOut, entry.id] : pushedOut, entry.t);
}

// Only an actual playback session may assign ownership. Cloud absorption keeps
// writing the shared store; its history cannot establish who watched a title.
// `byAccount`: a finished film that goes because an account said so was not taken off by anyone.
// `synced`: the same for one the person's other device said, but the place is the person's own.
export function saveLocalCw(
  entry: LocalCwEntry,
  ownerId?: string,
  shared = true,
  byAccount = false,
  synced = false,
): void {
  if (!entry.id || (entry.type !== "movie" && entry.type !== "series")) return;
  const isNuvio =
    isNuvioProviderActive() ||
    (ownerId != null && ownerId.startsWith("nuvio-")) ||
    (entry as any).external === "nuvio";
  if (isNuvio) {
    const eff = effectiveOwner(ownerId) || `nuvio-${getNuvioActiveSlot()}`;
    const nuvioEntry = { ...entry, external: "nuvio" as const };
    saveEntry(storeKey(false, eff), nuvioEntry, byAccount, synced);
    emit();
    return;
  }
  // Stremio mode: strictly reject any Nuvio items
  if ((entry as any).external === "nuvio") return;
  if (ownerId) for (const key of ownKeys(ownerId)) saveEntry(key, entry, byAccount, synced);
  const placed = byAccount && accountOfTwo() ? { ...entry, fromShared: { own: null } } : entry;
  if (shared) saveEntry(storeKey(false, ownerId), placed, byAccount, synced);
  emit();
}

/**
 * A place that comes from another device. One that counts as finished here, where another limit may
 * be chosen, is not kept, and that isn't told as taken off: over there it still goes on.
 */
export function saveSyncedCw(entry: LocalCwEntry, ownerId?: string, shared = true): void {
  saveLocalCw(entry, ownerId, shared, false, true);
}

/** One storage write and one notification for a cloud commit or progress pull. */
export function saveLocalCwBatch(entries: LocalCwEntry[], ownerId?: string, shared = true): void {
  const valid = entries.filter(
    (entry) => entry.id && (entry.type === "movie" || entry.type === "series"),
  );
  if (valid.length === 0) return;
  const targetKeys: string[] = [];
  if (isNuvioMode()) {
    targetKeys.push(storeKey(false, ownerId));
  } else {
    if (ownerId) targetKeys.push(storeKey(true, ownerId));
    if (shared) targetKeys.push(storeKey(false, ownerId));
  }
  let changed = false;
  for (const key of new Set(targetKeys)) {
    const all = { ...readAll(key) };
    let touched = false;
    for (const entry of valid) touched = applyEntry(all, entry) || touched;
    if (!touched) continue;
    const pushedOut = capEntries(all);
    writeAll(key, all, false, [...pushedOut, ...valid.map(({ id }) => id)]);
    changed = true;
  }
  if (changed) emit();
}

/** Only where the person themselves was: what may be told as theirs. */
export const listOwnLocalCw = (privateOnly?: boolean, ownerId?: string): LocalCwEntry[] =>
  listLocalCw(privateOnly, ownerId)
    .flatMap((entry) => ownPlace(entry) ?? [])
    .sort((a, b) => b.t - a.t);

export function listLocalCw(
  privateOnly = !!privateCwProfileId(),
  ownerId?: string,
): LocalCwEntry[] {
  const isNuvio = isNuvioMode() || (ownerId != null && ownerId.startsWith("nuvio-"));
  const entries = Object.values(seenBy(privateOnly, ownerId));
  if (!isNuvio) {
    return entries
      .filter((e) => !(e.id && (e as any).external === "nuvio"))
      .sort((a, b) => b.t - a.t);
  }
  return entries.sort((a, b) => b.t - a.t);
}

/**
 * Read-only view for the active shared scope: a card can exist in the shared
 * store and in the active profile's private store (the split that hid
 * private-only cards). Keep the newest checkpoint per content id.
 *
 * A private-only scope keeps the existing private behavior so a shared profile
 * can never read another profile's data.
 */
export function listLocalCwMerged(
  privateOnly = !!privateCwProfileId(),
  ownerId?: string,
): LocalCwEntry[] {
  if (privateOnly) return listLocalCw(true, ownerId);
  const merged = new Map<string, LocalCwEntry>();
  for (const all of [seenBy(false, ownerId), readAll(storeKey(true, ownerId))]) {
    for (const entry of Object.values(all)) {
      if (!entry?.id) continue;
      const held = merged.get(entry.id);
      if (!held || entry.t > held.t) merged.set(entry.id, entry);
    }
  }
  const isNuvio = isNuvioMode() || (ownerId != null && ownerId.startsWith("nuvio-"));
  const entries = [...merged.values()];
  if (!isNuvio) {
    return entries
      .filter((e) => !(e.id && (e as any).external === "nuvio"))
      .sort((a, b) => b.t - a.t);
  }
  return entries.sort((a, b) => b.t - a.t);
}

export function localCwEntry(
  id: string,
  privateOnly = !!privateCwProfileId(),
  ownerId?: string,
): LocalCwEntry | null {
  return seenBy(privateOnly, ownerId)[id] ?? null;
}

/** Newest checkpoint for an id across the shared and private local stores. */
export function localCwEntryMerged(
  id: string,
  privateOnly = !!privateCwProfileId(),
  ownerId?: string,
): LocalCwEntry | null {
  const shared = seenBy(false, ownerId)[id];
  if (privateOnly) return localCwEntry(id, true, ownerId);
  const priv = readAll(storeKey(true, ownerId))[id];
  if (!shared) return priv ?? null;
  if (!priv) return shared;
  return priv.t >= shared.t ? priv : shared;
}

type ClearOptions = {
  acknowledged?: boolean;
  /** An account no longer has it. Nobody took it off, so the other devices aren't told. */
  byAccount?: boolean;
  /** When another device took it off. Counted from now, a play of just after that would be lost. */
  at?: number;
  /** The one whose account is used here keeps theirs. */
  own?: boolean;
};

export function clearLocalCw(
  id: string,
  ownerOrOptions?: string | ClearOptions,
  options: ClearOptions = {},
): void {
  const ownerId = typeof ownerOrOptions === "string" ? ownerOrOptions : undefined;
  const { acknowledged, byAccount, at, own } =
    typeof ownerOrOptions === "object" ? ownerOrOptions : options;
  const isNuvio = isNuvioProviderActive() || (ownerId != null && ownerId.startsWith("nuvio-"));
  const targetKeys = new Set<string>();
  if (isNuvio) {
    const eff = effectiveOwner(ownerId) || `nuvio-${getNuvioActiveSlot()}`;
    targetKeys.add(storeKey(false, eff));
    targetKeys.add(storeKey(true, eff));
  } else {
    // Taken off the shared list by the one who uses it, it goes from their own as well.
    if (ownerId || borrowsShared()) for (const key of ownKeys(ownerId)) targetKeys.add(key);
    if (!own) {
      targetKeys.add(ownerId ? storeKey(false, ownerId) : storeKey(!!privateCwProfileId()));
      targetKeys.add(LEGACY_KEY);
    }
  }
  const cleanId = id.replace(/^(series|movie|tmdb):/, "").trim();
  const idVariants = new Set([id, cleanId, `tmdb:${cleanId}`, `series:${cleanId}`]);
  let changed = false;
  for (const key of targetKeys) {
    const all = readAll(key);
    let keyChanged = false;
    const next = { ...all };
    for (const vid of idVariants) {
      if (!(vid in next)) continue;
      const held = next[vid];
      // Another device took off this person's own place. What the account said later stays.
      if (at !== undefined && held.fromShared && held.t > at) {
        if (!held.fromShared.own) continue;
        next[vid] = { ...held, fromShared: { own: null } };
      } else delete next[vid];
      keyChanged = true;
    }
    if (keyChanged) {
      writeAll(key, next, acknowledged, byAccount ? [...idVariants] : [], at);
      changed = true;
    }
  }
  if (changed) emit();
}

/** Removes one checkpoint and keeps other episodes stored under an alias of the same show, unlike the id-wide `clearLocalCw`. Only a next episode an account no longer has goes this way, so nobody took it off. */
export function clearLocalCwEpisode(
  id: string,
  season: number,
  episode: number,
  ownerId?: string,
): void {
  const isNuvio = isNuvioProviderActive() || (ownerId != null && ownerId.startsWith("nuvio-"));
  const targetKeys = new Set<string>();
  if (isNuvio) {
    const eff = effectiveOwner(ownerId) || `nuvio-${getNuvioActiveSlot()}`;
    targetKeys.add(storeKey(false, eff));
    targetKeys.add(storeKey(true, eff));
  } else if (ownerId) {
    targetKeys.add(storeKey(true, ownerId));
    targetKeys.add(storeKey(false, ownerId));
  } else {
    targetKeys.add(storeKey(!!privateCwProfileId()));
    targetKeys.add(LEGACY_KEY);
  }
  const cleanId = id.replace(/^(series|movie|tmdb):/, "").trim();
  const idVariants = new Set([id, cleanId, `tmdb:${cleanId}`, `series:${cleanId}`]);
  let changed = false;
  for (const key of targetKeys) {
    const all = readAll(key);
    let keyChanged = false;
    const next = { ...all };
    for (const vid of idVariants) {
      const entry = next[vid];
      if (
        entry &&
        entry.season === season &&
        entry.episode === episode &&
        // Only the synthetic zero-progress next-up checkpoint is repairable; a real pause at that coordinate under another alias stays.
        (entry.positionMs ?? 0) <= 0
      ) {
        delete next[vid];
        keyChanged = true;
      }
    }
    if (keyChanged) {
      writeAll(key, next, false, [...idVariants]);
      changed = true;
    }
  }
  if (changed) emit();
}

/** Clear many continue-watching rows with one write per store and one notification. */
export function clearLocalCwBatch(
  ids: readonly string[],
  ownerId?: string,
  byAccount = false,
): void {
  const isNuvio = isNuvioProviderActive() || (ownerId != null && ownerId.startsWith("nuvio-"));
  const targetKeys = new Set<string>();
  if (isNuvio) {
    const eff = effectiveOwner(ownerId) || `nuvio-${getNuvioActiveSlot()}`;
    targetKeys.add(storeKey(false, eff));
    targetKeys.add(storeKey(true, eff));
  } else {
    if (ownerId || borrowsShared()) for (const key of ownKeys(ownerId)) targetKeys.add(key);
    targetKeys.add(ownerId ? storeKey(false, ownerId) : storeKey(!!privateCwProfileId()));
    targetKeys.add(LEGACY_KEY);
  }

  const validVariants = new Set<string>();
  for (const id of ids) {
    if (!id) continue;
    validVariants.add(id);
    const cleanId = id.replace(/^(series|movie|tmdb):/, "").trim();
    validVariants.add(cleanId);
    validVariants.add(`tmdb:${cleanId}`);
    validVariants.add(`series:${cleanId}`);
  }
  if (validVariants.size === 0) return;

  let changed = false;
  for (const key of targetKeys) {
    const all = readAll(key);
    const next = { ...all };
    let touched = false;
    for (const vid of validVariants) {
      if (!(vid in next)) continue;
      delete next[vid];
      touched = true;
    }
    if (!touched) continue;
    writeAll(key, next, false, byAccount ? [...validVariants] : []);
    changed = true;
  }
  if (changed) emit();
}

export function sanitizeStremioLocalCw(): void {
  try {
    let changed = false;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        key.startsWith(KEY_PREFIX) &&
        !key.includes(".nuvio-") &&
        !key.startsWith("harbor.localcw.v1.nuvio-")
      ) {
        const all = readAll(key);
        let keyChanged = false;
        const next: Record<string, LocalCwEntry> = {};
        for (const [id, entry] of Object.entries(all)) {
          if ((entry as any).external === "nuvio") {
            keyChanged = true;
            continue;
          }
          next[id] = entry;
        }
        if (keyChanged) {
          writeAll(key, next, false, Object.keys(all));
          changed = true;
        }
      }
    }
    if (changed) emit();
  } catch {}
}

export function clearAllNuvioLocalCw(): void {
  noteNuvioCleared();
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith("harbor.localcw.v1.nuvio-") ||
          key.includes(".nuvio-") ||
          key.startsWith("harbor.localcw.private.v1.nuvio-"))
      ) {
        toRemove.push(key);
      }
    }
    for (const k of toRemove) localStorage.removeItem(k);
    syncDurableStore();
    cache.clear();
    emit();
  } catch {}
}

/** For an account that leaves this device: nobody took these off, and the others keep them. */
/** Who uses the account of another one here has a shared store that is that one's: it stays. */
export function clearAllLocalCw(ownerId?: string): void {
  const keys = ownerId
    ? borrowsShared(ownerId)
      ? ownKeys(ownerId)
      : [storeKey(true, ownerId), storeKey(false, ownerId)]
    : [storeKey(!!privateCwProfileId())];
  let changed = false;
  for (const key of keys) {
    const all = readAll(key);
    if (Object.keys(all).length > 0) {
      writeAll(key, {}, false, Object.keys(all));
      changed = true;
    }
  }
  if (changed) emit();
}

/** Read from storage again, as after a restart. */
export function forgetLocalCw(): void {
  cache.clear();
  emit();
}

export function subscribeLocalCw(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function localCwVersion(): number {
  return version;
}

if (typeof window !== "undefined") {
  const identity = () => {
    const s = cwProfileScope();
    const acc = isNuvioMode() || s.profileId.startsWith("nuvio-") ? nuvioAccountId() : "";
    return `${acc}|${s.profileId}|${s.sharedId}`;
  };
  let lastProfile = identity();
  const onProfileChange = () => {
    const p = identity();
    if (p === lastProfile) return;
    lastProfile = p;
    cache.clear();
    emit();
  };
  // Pier Server: another browser changed the places. An older copy kept here would undo that when
  // it is written.
  window.addEventListener("storage", ({ key }) => {
    if (key === null) cache.clear();
    else if (!cache.delete(key)) return;
    emit();
  });
  window.addEventListener("harbor:active-profile-changed", onProfileChange);
  window.addEventListener("harbor:profiles-updated", onProfileChange);
  window.addEventListener("harbor:nuvio-profile-changed", onProfileChange);
  window.addEventListener("harbor:nuvio-state-changed", onProfileChange);
  window.addEventListener("harbor:account-provider-changed", () => {
    onProfileChange();
    if (!isNuvioProviderActive()) sanitizeStremioLocalCw();
  });
  if (!isNuvioProviderActive()) {
    sanitizeStremioLocalCw();
  }
}
