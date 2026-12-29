import {
  isNuvioProviderActive,
  getNuvioActiveSlot,
  nuvioWatchedScope,
  canPersistWatched,
  primaryProfileId,
} from "./active-profile-id";
import { alsoOnOwnTicks, forSync, onOwnTicks, sharedHere, ticksProfile } from "@/lib/ticks-of";
import type { LibraryItem } from "@/lib/stremio";
import { noteNotify } from "@/lib/render-cause";
import {
  dropPendingCritical,
  isLost,
  isReadableList,
  noteIfLost,
  persistCritical,
  waitingItem,
} from "@/lib/storage-recovery";
import { durableSetItem, syncDurableStore } from "@/lib/durable-store";

const PREFIXES = {
  watched: "harbor.manualwatched.v1.",
  unwatched: "harbor.manualunwatched.v1.",
  meta: "harbor.manualwatched.meta.v1.",
  dismissed: "harbor.manualwatched.dismissed.v1.",
  unwatchedAt: "harbor.manualunwatched.at.v1.",
  watchedAt: "harbor.manualwatched.at.v1.",
  remote: "harbor.manualwatched.fromremote.v1.",
  unsent: "harbor.manualunwatched.unsent.v1.",
} as const;

const LEGACY_KEYS: Record<keyof typeof PREFIXES, string> = {
  watched: "harbor.manualwatched.v1",
  unwatched: "harbor.manualunwatched.v1",
  meta: "harbor.manualwatched.meta.v1",
  dismissed: "harbor.manualwatched.dismissed.v1",
  unwatchedAt: "harbor.manualunwatched.at.v1",
  watchedAt: "harbor.manualwatched.at.v1",
  remote: "harbor.manualwatched.fromremote.v1",
  unsent: "harbor.manualunwatched.unsent.v1",
};

export type ManualWatchedMeta = {
  type: "series";
  name: string;
  poster?: string;
  background?: string;
  markedAt?: string;
};

const subs = new Set<() => void>();
let version = 0;
let watchedCache: Set<string> | null = null;
let unwatchedCache: Set<string> | null = null;
let metaCache: Record<string, ManualWatchedMeta> | null = null;
let dismissedCache: Set<string> | null = null;
let unwatchedAtCache: Record<string, number> | null = null;
let watchedAtCache: Record<string, number> | null = null;
let remoteCache: Set<string> | null = null;

function storeKey(kind: keyof typeof PREFIXES): string {
  if (isNuvioProviderActive()) {
    const scope = nuvioWatchedScope();
    const scopedKey = `${PREFIXES[kind]}${scope}`;
    if (!localStorage.getItem(scopedKey)) {
      const legacyKey = `${PREFIXES[kind]}nuvio.${getNuvioActiveSlot()}`;
      if (localStorage.getItem(legacyKey)) return legacyKey;
    }
    return scopedKey;
  }
  const id = ticksProfile();
  return id ? PREFIXES[kind] + id : LEGACY_KEYS[kind];
}

function migrateLegacy(): void {
  if (isNuvioProviderActive()) return;
  try {
    const pid = primaryProfileId();
    if (!pid) return;
    for (const kind of Object.keys(PREFIXES) as Array<keyof typeof PREFIXES>) {
      const legacy = localStorage.getItem(LEGACY_KEYS[kind]);
      if (!legacy) continue;
      const perKey = PREFIXES[kind] + pid;
      if (!localStorage.getItem(perKey)) localStorage.setItem(perKey, legacy);
      localStorage.removeItem(LEGACY_KEYS[kind]);
      syncDurableStore();
    }
  } catch {
    /* noop */
  }
}

let currentScope = "";

function ensureScope(): void {
  const sk = storeKey("watched");
  if (currentScope === sk) return;
  currentScope = sk;
  watchedCache = null;
  unwatchedCache = null;
  metaCache = null;
  dismissedCache = null;
  unwatchedAtCache = null;
  watchedAtCache = null;
  remoteCache = null;
}

function unwatchedAtMap(): Record<string, number> {
  ensureScope();
  if (!unwatchedAtCache) {
    migrateLegacy();
    try {
      const raw = JSON.parse(waitingItem(storeKey("unwatchedAt")) ?? "{}");
      unwatchedAtCache = raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
    } catch {
      unwatchedAtCache = {};
    }
  }
  return unwatchedAtCache;
}

function watchedAtMap(): Record<string, number> {
  ensureScope();
  if (!watchedAtCache) {
    migrateLegacy();
    try {
      const raw = JSON.parse(waitingItem(storeKey("watchedAt")) ?? "{}");
      watchedAtCache = raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
    } catch {
      watchedAtCache = {};
    }
  }
  return watchedAtCache;
}

function remoteSet(): Set<string> {
  ensureScope();
  if (!remoteCache) {
    migrateLegacy();
    remoteCache = loadSet(storeKey("remote"));
  }
  return remoteCache;
}

let unsent = new Set<string>();
let unsentWith: Record<string, number> | null = null;
let unsentIn = "";

/** Each account the profile was signed in to has its own: one is not told what was for another. */
function unsentKey(): string {
  const own = storeKey("unsent");
  if (isNuvioProviderActive()) return own;
  try {
    const session = JSON.parse(localStorage.getItem(`harbor.auth.${ticksProfile()}`) ?? "null");
    const account = session?.user?._id;
    return typeof account === "string" && account ? `${own}@${account}` : own;
  } catch {
    return own;
  }
}

/**
 * Episodes the person unticked here that the Stremio account does not know yet. Taking a mark off
 * the account needs this: a plain "not watched" here can be older than a mark made elsewhere.
 */
function unsentSet(): Set<string> {
  const at = unwatchedAtMap();
  const from = unsentKey();
  if (unsentWith !== at || unsentIn !== from) {
    unsentWith = at;
    unsentIn = from;
    unsent = loadSet(from);
    // Unticked while nobody was signed in: for whoever signs in next.
    const own = storeKey("unsent");
    if (from !== own) for (const k of loadSet(own)) unsent.add(k);
  }
  return unsent;
}

/** The lists of one profile and account, to be read again after another one was opened. */
export type ManualScope = {
  watched: string;
  unwatched: string;
  unsent: string;
  watchedAt: string;
};

export function manualScope(): ManualScope {
  return {
    watched: storeKey("watched"),
    unwatched: storeKey("unwatched"),
    unsent: unsentKey(),
    watchedAt: storeKey("watchedAt"),
  };
}

function isOpen(scope: ManualScope): boolean {
  // Drops what is kept in memory for a profile that is no longer open.
  ensureScope();
  return scope.watched === storeKey("watched") && scope.unsent === unsentKey();
}

function persistUnsent(): void {
  // The account that is in use is told, not the one the person has themselves.
  if (isNuvioProviderActive() || onOwnTicks()) return;
  const at = unwatchedAtMap();
  const kept = unsentSet();
  for (const k of kept) if (!(k in at)) kept.delete(k);
  persistCritical(unsentKey(), JSON.stringify([...kept]));
  const own = storeKey("unsent");
  if (own !== unsentKey() && localStorage.getItem(own)) localStorage.removeItem(own);
}

/** The account's list was written without these, or the write waits with them. */
export function noteUntickedSent(
  metaId: string,
  episodes: string[],
  scope: ManualScope = manualScope(),
): void {
  if (episodes.length === 0) return;
  const open = isOpen(scope);
  const kept = open ? unsentSet() : loadSet(scope.unsent);
  const before = kept.size;
  const sent = new Set(episodes);
  const prefixes = keyPrefixes([metaId]);
  for (const k of kept) {
    const prefix = prefixes.find((p) => k.startsWith(p));
    if (prefix && sent.has(k.slice(prefix.length).replace("|", ":"))) kept.delete(k);
  }
  if (open) persistUnsent();
  else if (kept.size < before) persistCritical(scope.unsent, JSON.stringify([...kept]));
}

function persistUnwatchedAt(): void {
  ensureScope();
  persistUnsent();
  persistCritical(storeKey("unwatchedAt"), JSON.stringify(unwatchedAtCache ?? {}));
}

function persistWatchedAt(): void {
  ensureScope();
  persistCritical(storeKey("watchedAt"), JSON.stringify(watchedAtCache ?? {}));
}

function persistRemote(): void {
  ensureScope();
  persistCritical(storeKey("remote"), JSON.stringify([...(remoteCache ?? [])]));
}

function loadMeta(): Record<string, ManualWatchedMeta> {
  ensureScope();
  if (metaCache) return metaCache;
  migrateLegacy();
  try {
    const raw = localStorage.getItem(storeKey("meta"));
    const parsed = raw ? JSON.parse(raw) : {};
    metaCache =
      parsed && typeof parsed === "object" ? (parsed as Record<string, ManualWatchedMeta>) : {};
  } catch {
    metaCache = {};
  }
  return metaCache;
}

function dismissedSet(): Set<string> {
  ensureScope();
  if (!dismissedCache) {
    migrateLegacy();
    dismissedCache = loadSet(storeKey("dismissed"));
  }
  return dismissedCache;
}

function undismiss(metaId: string): void {
  ensureScope();
  const set = dismissedSet();
  if (!set.has(metaId)) return;
  const next = new Set(set);
  next.delete(metaId);
  dismissedCache = next;
  try {
    durableSetItem(storeKey("dismissed"), JSON.stringify([...next]));
  } catch {
    return;
  }
  version += 1;
  notifySubs();
}

export function isManualWatchedDismissed(metaId: string): boolean {
  return dismissedSet().has(metaId);
}

export function dismissManualWatched(
  metaId: string,
  options: { acknowledged?: boolean } = {},
): void {
  if (!canPersistWatched()) return;
  ensureScope();
  const set = dismissedSet();
  if (set.has(metaId)) return;
  const next = new Set(set);
  next.add(metaId);
  try {
    durableSetItem(storeKey("dismissed"), JSON.stringify([...next]));
  } catch (error) {
    if (options.acknowledged)
      throw new Error("Could not save the change. Check available storage and try again.", {
        cause: error,
      });
    return;
  }
  dismissedCache = next;
  version += 1;
  notifySubs();
}

/** Throws when there is no room, for who waits for it. Nobody waits for the ticks nobody sees. */
function saveNow(key: string, value: string): void {
  if (onOwnTicks()) return void persistCritical(key, value);
  durableSetItem(key, value);
  dropPendingCritical(key);
}

function loadSet(storageKey: string): Set<string> {
  try {
    const arr = JSON.parse(waitingItem(storageKey) ?? "[]");
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function watchedSet(): Set<string> {
  ensureScope();
  if (!watchedCache) {
    migrateLegacy();
    watchedCache = loadSet(storeKey("watched"));
  }
  return watchedCache;
}

function unwatchedSet(): Set<string> {
  ensureScope();
  if (!unwatchedCache) {
    migrateLegacy();
    unwatchedCache = loadSet(storeKey("unwatched"));
  }
  return unwatchedCache;
}

function persist(on: Set<string>, off: Set<string>): void {
  ensureScope();
  watchedCache = on;
  unwatchedCache = off;
  for (const kind of ["watched", "unwatched"] as const) noteIfLost(storeKey(kind));
  persistCritical(storeKey("watched"), JSON.stringify([...on]));
  persistCritical(storeKey("unwatched"), JSON.stringify([...off]));
  version += 1;
  notifySubs();
}

function key(metaId: string, season: number, episode: number): string {
  return `${metaId}|${season}|${episode}`;
}

export function isManuallyWatched(metaId: string, season: number, episode: number): boolean {
  return stateInSets(watchedSet(), unwatchedSet(), metaId, season, episode) === true;
}

/**
 * Whether the tick shown for an episode is only another person's, who uses the same account. Playing
 * it to the end then makes it one's own as well.
 */
export const isTickOfAnother = (metaId: string, season: number, episode: number): boolean =>
  forSync(() => {
    if (!isManuallyWatched(metaId, season, episode)) return true;
    const shared = sharedHere();
    if (shared.size === 0) return false;
    const plain = metaId.replace(/^(series|movie|tmdb):/, "");
    return [metaId, plain, `tmdb:${plain}`, `series:${plain}`]
      .map((id) => key(id, season, episode))
      .every((name) => !watchedSet().has(name) || (remoteSet().has(name) && shared.has(name)));
  });

export function manualWatchedState(
  metaId: string,
  season: number,
  episode: number,
  altIds?: Array<string | null | undefined>,
): boolean | undefined {
  return stateInSets(watchedSet(), unwatchedSet(), metaId, season, episode, altIds);
}

/** An episode missing from Nuvio's snapshot is not an explicit cross-provider unwatch. */
export function manualWatchedStateForIndependentHistory(
  metaId: string,
  season: number,
  episode: number,
  altIds?: Array<string | null | undefined>,
): boolean | undefined {
  return stateInSets(
    watchedSet(),
    unwatchedSet(),
    metaId,
    season,
    episode,
    altIds,
    isNuvioProviderActive() ? unwatchedAtMap() : undefined,
  );
}

/** Capture only for a synchronous scan; create a new reader after state changes. */
export function createManualWatchedReader(): typeof manualWatchedState {
  const watched = new Set(watchedSet());
  const unwatched = new Set(unwatchedSet());
  return (metaId, season, episode, altIds) =>
    stateInSets(watched, unwatched, metaId, season, episode, altIds);
}

// Writes keep one exact key per recorded id. Variant matching happens here and
// in manualEpisodeKeys so a single title cannot become several CW cards.
function stateInSets(
  watched: Set<string>,
  unwatched: Set<string>,
  metaId: string,
  season: number,
  episode: number,
  altIds?: Array<string | null | undefined>,
  explicitUnwatchedAt?: Record<string, number>,
): boolean | undefined {
  const cleanId = metaId.replace(/^(series|movie|tmdb):/, "");
  const allCandidateIds = new Set<string>([
    metaId,
    cleanId,
    `tmdb:${cleanId}`,
    `series:${cleanId}`,
  ]);
  if (altIds && altIds.length > 0) {
    for (const alt of altIds) {
      if (!alt) continue;
      const cleanAlt = alt.replace(/^(series|movie|tmdb):/, "");
      allCandidateIds.add(alt);
      allCandidateIds.add(cleanAlt);
      allCandidateIds.add(`tmdb:${cleanAlt}`);
      allCandidateIds.add(`series:${cleanAlt}`);
    }
  }

  for (const id of allCandidateIds) {
    const k = key(id, season, episode);
    if (watched.has(k)) return true;
    if (unwatched.has(k) && (!explicitUnwatchedAt || explicitUnwatchedAt[k] > 0)) return false;
  }
  return undefined;
}

function keyPrefixes(ids: string[]): string[] {
  const allIds = new Set<string>(ids);
  for (const id of ids) {
    const clean = id.replace(/^(series|movie|tmdb):/, "");
    allIds.add(clean);
    allIds.add(`tmdb:${clean}`);
    allIds.add(`series:${clean}`);
  }
  return Array.from(allIds).map((id) => `${id}|`);
}

/** When the person last ticked an episode of a title, or 0. Marks from the account have no time. */
export function lastTickedAt(metaId: string, scope: ManualScope = manualScope()): number {
  const open = isOpen(scope);
  const on = open ? watchedSet() : loadSet(scope.watched);
  let times: Record<string, unknown> = {};
  try {
    times = open ? watchedAtMap() : (JSON.parse(waitingItem(scope.watchedAt) ?? "{}") ?? {});
  } catch {
    /* unreadable: then no time is known */
  }
  const prefixes = keyPrefixes([metaId]);
  let last = 0;
  for (const [k, at] of Object.entries(times))
    if (typeof at === "number" && at > last && on.has(k) && prefixes.some((p) => k.startsWith(p)))
      last = at;
  return last;
}

export function manualEpisodeKeys(
  metaId: string,
  altIds?: Array<string | null | undefined>,
  scope: ManualScope = manualScope(),
): {
  watched: Set<string>;
  unwatched: Set<string>;
  /** The unticked ones the Stremio account has not been told about yet. */
  unsent: Set<string>;
} {
  const ids = [metaId, ...(altIds ?? [])].filter(
    (id): id is string => typeof id === "string" && id.trim().length > 0,
  );
  const prefixes = keyPrefixes(ids);
  const collect = (src: Iterable<string>): Set<string> => {
    const out = new Set<string>();
    for (const k of src) {
      if (!prefixes.some((p) => k.startsWith(p))) continue;
      const parts = k.split("|");
      if (parts.length === 3) out.add(`${parts[1]}:${parts[2]}`);
    }
    return out;
  };
  const open = isOpen(scope);
  const off = open ? unwatchedSet() : loadSet(scope.unwatched);
  const waiting = open ? unsentSet() : loadSet(scope.unsent);
  return {
    watched: collect(open ? watchedSet() : loadSet(scope.watched)),
    unwatched: collect(off),
    unsent: collect([...waiting].filter((k) => off.has(k))),
  };
}

export function reconcileNuvioWatchedEpisodes(
  slot: number,
  serverEpisodeKeys: Set<string>,
  targetSeriesIdsOrAccountId?: Set<string> | string,
  maybeAccountId?: string,
): { changed: boolean; newlyWatchedShows: Set<string> } {
  const targetSeriesIds =
    targetSeriesIdsOrAccountId instanceof Set ? targetSeriesIdsOrAccountId : undefined;
  const accountId =
    typeof targetSeriesIdsOrAccountId === "string" ? targetSeriesIdsOrAccountId : maybeAccountId;

  let scope = nuvioWatchedScope(slot, accountId);
  let sk = `${PREFIXES.watched}${scope}`;
  let unsk = `${PREFIXES.unwatched}${scope}`;
  if (!localStorage.getItem(sk) && localStorage.getItem(`${PREFIXES.watched}nuvio.${slot}`)) {
    sk = `${PREFIXES.watched}nuvio.${slot}`;
    unsk = `${PREFIXES.unwatched}nuvio.${slot}`;
  }

  const currentLocalWatched = loadSet(sk);
  const currentLocalUnwatched = loadSet(unsk);

  let changed = false;
  const newlyWatchedShows = new Set<string>();

  for (const sKey of Array.from(serverEpisodeKeys)) {
    const parts = sKey.split("|");
    if (parts.length === 3) {
      const showId = parts[0];
      const s = parts[1];
      const e = parts[2];
      const clean = showId.replace(/^(series|movie|tmdb):/, "");
      serverEpisodeKeys.add(`${clean}|${s}|${e}`);
      serverEpisodeKeys.add(`tmdb:${clean}|${s}|${e}`);
      serverEpisodeKeys.add(`series:${clean}|${s}|${e}`);
    }
  }

  for (const sKey of serverEpisodeKeys) {
    if (!currentLocalWatched.has(sKey)) {
      currentLocalWatched.add(sKey);
      currentLocalUnwatched.delete(sKey);
      changed = true;
      const sid = sKey.split("|")[0];
      if (sid) {
        newlyWatchedShows.add(sid);
        const clean = sid.replace(/^(series|movie|tmdb):/, "");
        newlyWatchedShows.add(clean);
        newlyWatchedShows.add(`tmdb:${clean}`);
        newlyWatchedShows.add(`series:${clean}`);
      }
    }
  }

  // Prune local episodes:
  // Case A: Targeted reconciliation (e.g. from detail.tsx for a specific series like Tulsa King)
  if (targetSeriesIds && targetSeriesIds.size > 0) {
    const serverSeasonEpisodes = new Set<string>();
    for (const sKey of serverEpisodeKeys) {
      const parts = sKey.split("|");
      if (parts.length === 3) {
        const clean = parts[0]?.replace(/^(series|movie|tmdb):/, "");
        serverSeasonEpisodes.add(`${clean}|${parts[1]}|${parts[2]}`);
      }
    }
    const watchedTimes = watchedAtMap();
    const now = Date.now();
    for (const lKey of Array.from(currentLocalWatched)) {
      const parts = lKey.split("|");
      const showId = parts[0];
      const cleanShowId = showId?.replace(/^(series|movie|tmdb):/, "");
      const isTargetShow =
        showId &&
        (targetSeriesIds.has(showId) || (cleanShowId && targetSeriesIds.has(cleanShowId)));
      const hasOnServer =
        serverEpisodeKeys.has(lKey) ||
        (cleanShowId &&
          parts.length === 3 &&
          serverSeasonEpisodes.has(`${cleanShowId}|${parts[1]}|${parts[2]}`));
      const locallyMarkedRecent = now - (watchedTimes[lKey] || 0) < 60_000;
      if (isTargetShow && !hasOnServer && !locallyMarkedRecent) {
        currentLocalWatched.delete(lKey);
        currentLocalUnwatched.add(lKey);
        changed = true;
      }
    }
  } else if (serverEpisodeKeys.size > 0) {
    // Case B: General sync - only prune for shows the server returned records for
    const serverShowsWithEpisodes = new Set<string>();
    for (const sKey of serverEpisodeKeys) {
      const parts = sKey.split("|");
      if (parts[0]) {
        const sid = parts[0];
        const clean = sid.replace(/^(series|movie|tmdb):/, "");
        serverShowsWithEpisodes.add(sid);
        serverShowsWithEpisodes.add(clean);
        serverShowsWithEpisodes.add(`tmdb:${clean}`);
        serverShowsWithEpisodes.add(`series:${clean}`);
      }
    }

    for (const lKey of Array.from(currentLocalWatched)) {
      const parts = lKey.split("|");
      const showId = parts[0];
      const cleanShowId = showId?.replace(/^(series|movie|tmdb):/, "");
      if (
        (serverShowsWithEpisodes.has(showId) ||
          (cleanShowId && serverShowsWithEpisodes.has(cleanShowId))) &&
        !serverEpisodeKeys.has(lKey)
      ) {
        currentLocalWatched.delete(lKey);
        currentLocalUnwatched.add(lKey);
        changed = true;
      }
    }
  }

  if (changed) {
    persistCritical(sk, JSON.stringify([...currentLocalWatched]));
    persistCritical(unsk, JSON.stringify([...currentLocalUnwatched]));
    if (currentScope === sk) {
      watchedCache = currentLocalWatched;
      unwatchedCache = currentLocalUnwatched;
    } else {
      watchedCache = null;
      unwatchedCache = null;
      currentScope = "";
    }
    version += 1;
    notifySubs();
  }
  return { changed, newlyWatchedShows };
}

export function manualWatchedRawKeys(): string[] {
  return [...watchedSet()];
}

/** For the devices this profile syncs with. Nuvio reads these times to keep fresh marks. */
function noteWatchedAt(keys: string[], watched: boolean, now: number): void {
  if (isNuvioProviderActive()) return;
  const at = watchedAtMap();
  for (const k of keys) {
    if (watched) at[k] = now;
    else delete at[k];
  }
  persistWatchedAt();
}

export type EpisodeMarks = {
  /** Nothing was ever kept here, or it was cleared or lost: not the same as everything unticked. */
  absent: boolean;
  watched: ReadonlySet<string>;
  /** Unticked by the person, never merely missing. */
  unwatched: ReadonlySet<string>;
  /** Ticks that came from Stremio, which does not say when. */
  remote: ReadonlySet<string>;
  /** When the person did it, in milliseconds. Older marks have none. */
  at: (key: string) => number | undefined;
};

/** Every mark as "<id>|<season>|<episode>", or null when they can't be read or are not Pier's. */
export function episodeMarksToSync(): EpisodeMarks | null {
  if (isNuvioProviderActive() || !canPersistWatched()) return null;
  const watched = watchedSet();
  for (const kind of ["watched", "unwatched", "remote"] as const)
    if (!isReadableList(localStorage.getItem(storeKey(kind)))) return null;
  const [on, off] = [watchedAtMap(), unwatchedAtMap()];
  return {
    absent:
      (localStorage.getItem(storeKey("watched")) === null &&
        localStorage.getItem(storeKey("unwatched")) === null) ||
      isLost(storeKey("watched")) ||
      isLost(storeKey("unwatched")),
    watched,
    unwatched: new Set([...unwatchedSet()].filter((k) => off[k] > 0)),
    remote: remoteSet(),
    at: (k) => (watched.has(k) ? on[k] : off[k]),
  };
}

/** What other devices ticked and unticked. Only kept here, not sent on to any service. */
export function placeSyncedEpisodeMarks(
  tick: ReadonlyMap<string, number>,
  untick: ReadonlyMap<string, number>,
): void {
  if (isNuvioProviderActive() || !canPersistWatched()) return;
  if (tick.size === 0 && untick.size === 0) return;
  const on = new Set(watchedSet());
  const off = new Set(unwatchedSet());
  const [wat, at, rem] = [watchedAtMap(), unwatchedAtMap(), remoteSet()];
  for (const [k, when] of tick) {
    on.add(k);
    off.delete(k);
    rem.delete(k);
    delete at[k];
    wat[k] = when;
  }
  for (const [k, when] of untick) {
    on.delete(k);
    off.add(k);
    rem.delete(k);
    delete wat[k];
    at[k] = when;
  }
  persistRemote();
  persistWatchedAt();
  persistUnwatchedAt();
  persist(on, off);
}

export function setManualWatched(
  // A choice made by the person, so the Stremio account is told about it as well.
  metaId: string,
  season: number,
  episode: number,
  watched: boolean,
): void {
  if (!canPersistWatched()) return;
  if (!watched) unsentSet().add(key(metaId, season, episode));
  const on = new Set(watchedSet());
  const off = new Set(unwatchedSet());
  const at = unwatchedAtMap();
  const rem = remoteSet();
  const now = Date.now();
  const k = key(metaId, season, episode);
  if (watched) {
    on.add(k);
    off.delete(k);
    delete at[k];
  } else {
    on.delete(k);
    off.add(k);
    at[k] = now;
  }
  if (rem.delete(k)) persistRemote();
  noteWatchedAt([k], watched, now);
  persistUnwatchedAt();
  persist(on, off);
  alsoOnOwnTicks(() => setManualWatched(metaId, season, episode, watched));
}

export function setManualWatchedUpTo(
  metaId: string,
  season: number,
  episode: number,
  watched: boolean,
): void {
  if (!canPersistWatched()) return;
  const on = new Set(watchedSet());
  const off = new Set(unwatchedSet());
  const at = unwatchedAtMap();
  const rem = remoteSet();
  const now = Date.now();
  let remChanged = false;
  const keys: string[] = [];
  for (let e = 1; e <= episode; e++) {
    const k = key(metaId, season, e);
    if (watched) {
      on.add(k);
      off.delete(k);
      delete at[k];
    } else {
      unsentSet().add(k);
      on.delete(k);
      off.add(k);
      at[k] = now;
    }
    if (rem.delete(k)) remChanged = true;
    keys.push(k);
  }
  if (remChanged) persistRemote();
  noteWatchedAt(keys, watched, now);
  persistUnwatchedAt();
  persist(on, off);
  alsoOnOwnTicks(() => setManualWatchedUpTo(metaId, season, episode, watched));
}

export function setManualWatchedMany(
  metaId: string,
  episodes: Array<{ season: number; episode: number }>,
  watched: boolean,
): void {
  if (!canPersistWatched()) return;
  const on = new Set(watchedSet());
  const off = new Set(unwatchedSet());
  const at = unwatchedAtMap();
  const wat = watchedAtMap();
  const rem = remoteSet();
  const now = Date.now();
  let remChanged = false;
  for (const { season, episode } of episodes) {
    const k = key(metaId, season, episode);
    if (watched) {
      on.add(k);
      off.delete(k);
      delete at[k];
      wat[k] = now;
    } else {
      unsentSet().add(k);
      on.delete(k);
      off.add(k);
      at[k] = now;
      delete wat[k];
    }
    if (rem.delete(k)) remChanged = true;
  }
  if (remChanged) persistRemote();
  persistUnwatchedAt();
  persistWatchedAt();
  persist(on, off);
  alsoOnOwnTicks(() => setManualWatchedMany(metaId, episodes, watched));
}

export function unwatchedAt(metaId: string, season: number, episode: number): number | undefined {
  return unwatchedAtMap()[key(metaId, season, episode)];
}

/** Each accepted storage write survives a later failure; reload the actual partial state. */
export function setManualWatchedManyAcknowledged(
  metaId: string,
  episodes: Array<{ season: number; episode: number }>,
  watched: boolean,
): void {
  if (!canPersistWatched()) return;
  const on = new Set(watchedSet());
  const off = new Set(unwatchedSet());
  const at = { ...unwatchedAtMap() };
  const wat = { ...watchedAtMap() };
  const remote = new Set(remoteSet());
  const now = Date.now();
  for (const { season, episode } of episodes) {
    const k = key(metaId, season, episode);
    if (watched) {
      on.add(k);
      off.delete(k);
      delete at[k];
      wat[k] = now;
    } else {
      unsentSet().add(k);
      on.delete(k);
      off.add(k);
      at[k] = now;
      delete wat[k];
    }
    remote.delete(k);
  }
  try {
    ensureScope();
    persistCritical(storeKey("watchedAt"), JSON.stringify(wat));
    saveNow(storeKey("unwatchedAt"), JSON.stringify(at));
    if (!onOwnTicks()) saveNow(unsentKey(), JSON.stringify([...unsentSet()]));
    saveNow(storeKey("remote"), JSON.stringify([...remote]));
    // Clear the opposing override before setting the requested state.
    const pairs = watched
      ? ([
          ["unwatched", off],
          ["watched", on],
        ] as const)
      : ([
          ["watched", on],
          ["unwatched", off],
        ] as const);
    for (const [name, values] of pairs) saveNow(storeKey(name), JSON.stringify([...values]));
  } finally {
    watchedCache = null;
    unwatchedCache = null;
    unwatchedAtCache = null;
    watchedAtCache = null;
    remoteCache = null;
    version += 1;
    notifySubs();
  }
  alsoOnOwnTicks(() => setManualWatchedManyAcknowledged(metaId, episodes, watched));
}

export function remoteWatchedKeys(metaId: string): Set<string> {
  const prefix = `${metaId}|`;
  const out = new Set<string>();
  for (const k of remoteSet()) {
    if (!k.startsWith(prefix)) continue;
    const parts = k.split("|");
    if (parts.length === 3) out.add(`${parts[1]}:${parts[2]}`);
  }
  return out;
}

export function applyRemoteWatched(
  metaId: string,
  add: Array<{ season: number; episode: number }>,
  unset: Array<{ season: number; episode: number }>,
): void {
  if (!canPersistWatched()) return;
  if (add.length === 0 && unset.length === 0) return;
  const on = new Set(watchedSet());
  const off = new Set(unwatchedSet());
  const at = unwatchedAtMap();
  const rem = remoteSet();
  const mine = unsentSet();
  for (const { season, episode } of add) {
    const k = key(metaId, season, episode);
    if (mine.has(k) && off.has(k)) continue;
    on.add(k);
    off.delete(k);
    delete at[k];
    rem.add(k);
  }
  for (const { season, episode } of unset) {
    const k = key(metaId, season, episode);
    on.delete(k);
    off.delete(k);
    delete at[k];
    rem.delete(k);
  }
  persistUnwatchedAt();
  persistRemote();
  persist(on, off);
}

export function recordManualWatchedMeta(metaId: string, meta: ManualWatchedMeta): void {
  if (!canPersistWatched()) return;
  alsoOnOwnTicks(() => recordManualWatchedMeta(metaId, meta));
  const all = loadMeta();
  const prev = all[metaId];
  undismiss(metaId);
  const entry: ManualWatchedMeta = { ...meta, markedAt: new Date().toISOString() };
  const next = { ...all, [metaId]: entry };
  metaCache = next;
  try {
    durableSetItem(storeKey("meta"), JSON.stringify(next));
  } catch {
    return;
  }
  if (
    prev &&
    prev.name === meta.name &&
    prev.poster === meta.poster &&
    prev.background === meta.background
  ) {
    return;
  }
  version += 1;
  notifySubs();
}

function metaBaseId(metaId: string): string {
  return metaId.replace(/^(series|movie|tmdb):/, "").trim();
}

function metaTitleKey(meta: ManualWatchedMeta): string | null {
  const name = (meta.name ?? "")
    .toLowerCase()
    .replace(/\(\d{4}\)/g, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
  const poster = (meta.poster ?? "").trim();
  return name && poster ? `${name}|${poster}` : null;
}

function bestWatchedFor(
  metaId: string,
  best: Map<string, { season: number; episode: number }>,
): { season: number; episode: number } | null {
  const base = metaBaseId(metaId);
  for (const id of new Set([metaId, base, `tmdb:${base}`, `series:${base}`])) {
    const hit = best.get(id);
    if (hit) return hit;
  }
  return null;
}

export function manualWatchedLibraryItems(): LibraryItem[] {
  const meta = loadMeta();
  const entries = Object.entries(meta);
  if (entries.length === 0) return [];
  const best = new Map<string, { season: number; episode: number }>();
  for (const k of watchedSet()) {
    const parts = k.split("|");
    if (parts.length !== 3) continue;
    const [metaId, s, e] = parts;
    const season = Number(s);
    const episode = Number(e);
    if (!metaId || !Number.isFinite(season) || !Number.isFinite(episode)) continue;
    const cur = best.get(metaId);
    if (!cur || season > cur.season || (season === cur.season && episode > cur.episode)) {
      best.set(metaId, { season, episode });
    }
  }

  // A single title can be recorded under several ids: the playback id
  // (`tmdb:tv:...`), the library/IMDb id (`tt...`), and the derived
  // clean/tmdb/series variants. Emit one card per title, not one per id.
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    if (!parent.has(id)) parent.set(id, id);
    let current = id;
    while (parent.get(current) !== current) current = parent.get(current)!;
    while (parent.get(id) !== id) {
      const next = parent.get(id)!;
      parent.set(id, current);
      id = next;
    }
    return current;
  };
  const union = (a: string, b: string) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootA, rootB);
  };
  const byBase = new Map<string, string>();
  const byTitle = new Map<string, string>();
  for (const [metaId, m] of entries) {
    if (!metaId) continue;
    find(metaId);
    const base = metaBaseId(metaId);
    const basePrev = byBase.get(base);
    if (basePrev) union(basePrev, metaId);
    else byBase.set(base, metaId);
    const title = metaTitleKey(m);
    if (!title) continue;
    const titlePrev = byTitle.get(title);
    if (titlePrev) union(titlePrev, metaId);
    else byTitle.set(title, metaId);
  }

  const groups = new Map<
    string,
    {
      ids: string[];
      meta: ManualWatchedMeta;
      canonicalId: string;
      stamp: number;
      best: { season: number; episode: number } | null;
    }
  >();
  for (const [metaId, m] of entries) {
    if (!metaId) continue;
    const root = find(metaId);
    let group = groups.get(root);
    if (!group) {
      group = { ids: [], meta: m, canonicalId: metaId, stamp: -Infinity, best: null };
      groups.set(root, group);
    }
    group.ids.push(metaId);
    const ep = bestWatchedFor(metaId, best);
    if (
      ep &&
      (!group.best ||
        ep.season > group.best.season ||
        (ep.season === group.best.season && ep.episode > group.best.episode))
    ) {
      group.best = ep;
    }
    const stamp = Date.parse(m.markedAt ?? "") || 0;
    if (stamp >= group.stamp) {
      group.stamp = stamp;
      group.meta = m;
      group.canonicalId = metaId;
    }
  }

  const out: LibraryItem[] = [];
  const dismissed = dismissedSet();
  const now = new Date().toISOString();
  for (const group of groups.values()) {
    const ep = group.best;
    if (!ep || dismissed.has(group.canonicalId)) continue;
    const m = group.meta;
    const stamp = m.markedAt ?? now;
    const altIds = group.ids.filter((id) => id !== group.canonicalId);
    out.push({
      _id: group.canonicalId,
      altIds: altIds.length > 0 ? altIds : undefined,
      type: "series",
      name: m.name,
      poster: m.poster,
      background: m.background,
      state: {
        timeOffset: 0,
        duration: 0,
        season: ep.season,
        episode: ep.episode,
        video_id: `${group.canonicalId}:${ep.season}:${ep.episode}`,
        flaggedWatched: 1,
        lastWatched: stamp,
      },
      removed: false,
      temp: false,
      _ctime: stamp,
      _mtime: stamp,
      manualWatched: true,
    });
  }
  return out;
}

function notifySubs(): void {
  if (onOwnTicks()) return;
  noteNotify("store:manual-watched");
  for (const fn of subs) fn();
}

export function subscribeManualWatched(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function manualWatchedVersion(): number {
  return version;
}

export function resetManualWatchedCache(): void {
  currentScope = "";
  watchedCache = null;
  unwatchedCache = null;
  metaCache = null;
  dismissedCache = null;
  unwatchedAtCache = null;
  remoteCache = null;
  version += 1;
  notifySubs();
}

export function clearManualWatched(profileOrSlot?: string | number): void {
  try {
    for (const kind of Object.keys(PREFIXES) as Array<keyof typeof PREFIXES>) {
      if (profileOrSlot != null) {
        const slotKey =
          typeof profileOrSlot === "number" || /^\d+$/.test(String(profileOrSlot))
            ? `nuvio.${profileOrSlot}`
            : String(profileOrSlot);
        localStorage.removeItem(`${PREFIXES[kind]}${slotKey}`);
        dropPendingCritical(`${PREFIXES[kind]}${slotKey}`);
      } else {
        localStorage.removeItem(LEGACY_KEYS[kind]);
        const id = ticksProfile();
        if (id) localStorage.removeItem(`${PREFIXES[kind]}${id}`);
        if (id) dropPendingCritical(`${PREFIXES[kind]}${id}`);
      }
    }
  } catch {}
  syncDurableStore();
  resetManualWatchedCache();
}

export function clearAllNuvioManualWatched(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith("harbor.manualwatched.v1.nuvio.") ||
          k.startsWith("harbor.manualunwatched.v1.nuvio.") ||
          k.startsWith("harbor.manualwatched.meta.v1.nuvio.") ||
          k.startsWith("harbor.manualwatched.dismissed.v1.nuvio.") ||
          k.startsWith("harbor.manualunwatched.at.v1.nuvio.") ||
          k.startsWith("harbor.manualwatched.fromremote.v1.nuvio.") ||
          k.includes(".nuvio."))
      ) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch {}
  syncDurableStore();
  resetManualWatchedCache();
}

if (typeof window !== "undefined") {
  const onReset = () => {
    currentScope = "";
    watchedCache = null;
    unwatchedCache = null;
    metaCache = null;
    dismissedCache = null;
    unwatchedAtCache = null;
    remoteCache = null;
    version += 1;
    notifySubs();
  };
  window.addEventListener("harbor:active-profile-changed", onReset);
  window.addEventListener("harbor:profiles-updated", onReset);
  window.addEventListener("harbor:account-provider-changed", onReset);
  window.addEventListener("harbor:nuvio-profile-changed", onReset);
  window.addEventListener("harbor:nuvio-state-changed", onReset);
  window.addEventListener("harbor:watched-changed", onReset);
}
