import type { Meta } from "@/lib/cinemeta";
import { libraryGetOneStrict, libraryLacks, type LibraryItem } from "@/lib/stremio";
import { rosterProfileIds, stremioAccountId, stremioAccountOf } from "@/lib/stremio-session";
import {
  cloudLibraryPutDetailed,
  keepChanges,
  waitingMarks,
  type TitleChoice,
} from "@/lib/stremio-write-queue";
import {
  lastTickedAt,
  manualEpisodeKeys,
  manualScope,
  noteUntickedSent,
} from "@/lib/manual-watched";
import { addMarks, joinMarks, videosForMarks, type WaitingMarks } from "@/lib/stremio-marks";
import { withItemLock } from "@/lib/stremio-item-lock";
import { runWrite } from "@/lib/stremio-running-writes";
import { detectAnimeForCw, isDetectedAnime } from "@/lib/anime-detect";
import { isNuvioProviderActive, stremioProfileId } from "./active-profile-id";

const ANIME_ID = /^(kitsu|mal|anilist|anidb):/;

const FRESH_KEY_PREFIX = "harbor.stremio.freshwatched.v1.";
const LEGACY_FRESH_KEY = "harbor.stremio.freshwatched.v1";
const PROFILES_KEY = "harbor.profiles.v1";
const FRESH_CAP = 300;
type Fresh = {
  watched: string | null;
  mtime: number;
  /** The Stremio account it was sent to. */
  account?: string;
  sentAt?: number;
};
const freshStores = new Map<string, Map<string, Fresh>>();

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
  const id = activeProfileId();
  return id ? FRESH_KEY_PREFIX + id : LEGACY_FRESH_KEY;
}

function migrateLegacy(): void {
  try {
    const legacy = localStorage.getItem(LEGACY_FRESH_KEY);
    if (!legacy) return;
    const pid = primaryProfileId();
    if (!pid) return;
    const perKey = FRESH_KEY_PREFIX + pid;
    if (!localStorage.getItem(perKey)) localStorage.setItem(perKey, legacy);
    localStorage.removeItem(LEGACY_FRESH_KEY);
  } catch {
    /* noop */
  }
}

/** What one profile's store holds. */
function freshIn(key: string): Map<string, Fresh> {
  migrateLegacy();
  const loaded = freshStores.get(key);
  if (loaded) return loaded;
  const fresh = new Map<string, Fresh>();
  freshStores.set(key, fresh);
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null");
    if (raw && typeof raw === "object") {
      for (const [id, v] of Object.entries(raw as Record<string, Partial<Fresh> | null>)) {
        if (v && typeof v.mtime === "number") {
          fresh.set(id, {
            watched: typeof v.watched === "string" ? v.watched : null,
            mtime: v.mtime,
            ...(typeof v.account === "string" && { account: v.account }),
            ...(typeof v.sentAt === "number" && { sentAt: v.sentAt }),
          });
        }
      }
    }
  } catch {}
  return fresh;
}

/** The store of a profile that is signed in to this account; the open profile comes first. */
function storeKeyFor(authKey: string): string {
  const open = stremioProfileId();
  const owner = [open, ...rosterProfileIds()].find(
    (id) => id && stremioAccountOf(id)?.authKey === authKey,
  );
  return owner ? FRESH_KEY_PREFIX + owner : storeKey();
}

function setFresh(authKey: string, id: string, watched: string, mtime: number): void {
  const key = storeKeyFor(authKey);
  const fresh = freshIn(key);
  fresh.set(id, { watched, mtime, account: stremioAccountId(authKey), sentAt: Date.now() });
  try {
    if (fresh.size > FRESH_CAP) {
      const sorted = [...fresh.entries()].sort((a, b) => a[1].mtime - b[1].mtime);
      for (let i = 0; i < sorted.length - FRESH_CAP; i++) fresh.delete(sorted[i][0]);
    }
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(fresh)));
  } catch {}
}

/** Older versions didn't note the account, so theirs only count when there is just one here. */
function onlyAccount(): string | undefined {
  const ids = new Set(rosterProfileIds().flatMap((id) => stremioAccountOf(id)?.id ?? []));
  return ids.size === 1 ? [...ids][0] : undefined;
}

/** The marks this device last sent to an account, whichever profile sent them. */
export function freshestWatched(id: string, authKey: string): Fresh | undefined {
  const account = stremioAccountId(authKey);
  let newest: Fresh | undefined;
  for (const key of new Set([storeKey(), ...rosterProfileIds().map((p) => FRESH_KEY_PREFIX + p)])) {
    const kept = freshIn(key).get(id);
    if (!kept || (kept.account ?? onlyAccount()) !== account) continue;
    if (!newest || kept.mtime > newest.mtime) newest = kept;
  }
  return newest;
}

/** This account held the title's marks before, so an answer without the title is no real one. */
export function accountHadTitle(authKey: string, id: string): boolean {
  const kept = freshestWatched(id, authKey);
  return !!kept?.watched && !libraryLacks(authKey, id, kept.sentAt ?? kept.mtime);
}

export function freshWatchedIds(): string[] {
  return [...freshIn(storeKey()).keys()];
}

export function clearStremioFreshWatched(profileId?: string): void {
  freshStores.clear();
  try {
    if (profileId) {
      localStorage.removeItem(FRESH_KEY_PREFIX + profileId);
      return;
    }
    localStorage.removeItem(LEGACY_FRESH_KEY);
    localStorage.removeItem(storeKey());
  } catch {}
}

type CinemetaVideo = NonNullable<Meta["videos"]>[number];

type FullState = {
  lastWatched: string;
  timeWatched: number;
  timeOffset: number;
  overallTimeWatched: number;
  timesWatched: number;
  flaggedWatched: number;
  duration: number;
  video_id: string | null;
  watched: string | null;
  lastVidReleased: string | null;
  noNotif: boolean;
};

function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function baseState(base: LibraryItem | null): FullState {
  const s = (base?.state ?? {}) as Record<string, unknown>;
  return {
    lastWatched: typeof s.lastWatched === "string" ? s.lastWatched : new Date().toISOString(),
    timeWatched: num(s.timeWatched, 0),
    timeOffset: num(s.timeOffset, 0),
    overallTimeWatched: num(s.overallTimeWatched, 0),
    timesWatched: num(s.timesWatched, 0),
    flaggedWatched: num(s.flaggedWatched, 0),
    duration: num(s.duration, 0),
    video_id: typeof s.video_id === "string" ? s.video_id : null,
    watched: typeof s.watched === "string" && s.watched.length > 0 ? s.watched : null,
    lastVidReleased: typeof s.lastVidReleased === "string" ? s.lastVidReleased : null,
    noNotif: s.noNotif === true,
  };
}

function libraryItemFor(
  base: LibraryItem | null,
  meta: Meta,
  canonicalId: string,
  state: FullState,
  now: string,
): LibraryItem | null {
  const name = (base?.name?.trim() || meta.name || "").trim();
  if (!name) return null;
  const baseRecord = base as unknown as Record<string, unknown> | null;
  const baseHints = (baseRecord?.behaviorHints ?? {}) as Record<string, unknown>;
  const posterShape = baseRecord?.posterShape;
  return {
    _id: canonicalId,
    type: base?.type ?? (meta.type === "series" ? "series" : "movie"),
    name,
    poster: meta.poster ?? base?.poster ?? null,
    posterShape:
      posterShape === "square" || posterShape === "landscape" || posterShape === "poster"
        ? posterShape
        : "poster",
    background: meta.background ?? base?.background,
    state,
    behaviorHints: {
      defaultVideoId: baseHints.defaultVideoId ?? null,
      featuredVideoId: baseHints.featuredVideoId ?? null,
      hasScheduledVideos: baseHints.hasScheduledVideos ?? false,
    },
    removed: base ? base.removed === true : false,
    // Recording watched state does not create an explicit bookmark.
    temp: base ? base.removed === true || base.temp === true : true,
    _ctime: base?._ctime ?? now,
    _mtime: now,
  } as unknown as LibraryItem;
}

async function putWithState(
  authKey: string,
  meta: Meta,
  canonicalId: string,
  patch: (
    base: LibraryItem | null,
    prev: FullState,
  ) => Partial<FullState> | Promise<Partial<FullState>>,
  sentMarks?: () => WaitingMarks | undefined,
  onSent?: (marks: WaitingMarks) => void,
  keep?: (item: LibraryItem, known: boolean) => void,
  choice?: TitleChoice,
  hadTitle = () => accountHadTitle(authKey, canonicalId),
  /** When the title was last watched, for a write that is not about watching it now. */
  watchedAt?: (base: LibraryItem | null) => string,
): Promise<boolean> {
  if (isNuvioProviderActive()) return true;
  return withItemLock(canonicalId, async () => {
    const known = hadTitle();
    let base: LibraryItem | null = null;
    let read = false;
    try {
      base = await libraryGetOneStrict(authKey, canonicalId);
      read = base != null || !known;
    } catch {
      /* tried again later */
    }
    // With Nuvio chosen meanwhile nothing goes to Stremio, so it waits like without an answer.
    if (!read || isNuvioProviderActive()) {
      const now = new Date().toISOString();
      const state = { ...baseState(null), lastWatched: watchedAt?.(null) ?? now };
      const item = libraryItemFor(null, meta, canonicalId, state, now);
      if (item) keep?.(item, known);
      return false;
    }
    const prev = baseState(base);
    const now = new Date().toISOString();
    const changes = await patch(base, prev);
    const state: FullState = { ...prev, ...changes, lastWatched: watchedAt?.(base) ?? now };
    const item = libraryItemFor(base, meta, canonicalId, state, now);
    if (!item) return false;
    const marks = sentMarks?.();
    const { ok, sealed } = await cloudLibraryPutDetailed(authKey, item, { marks, choice });
    // Nuvio was chosen after the account was read, so nothing was sent: it waits for Stremio.
    if (sealed) {
      keep?.(item, known);
      return false;
    }
    if (marks) onSent?.(marks);
    if (ok && state.watched != null) setFresh(authKey, canonicalId, state.watched, Date.parse(now));
    return ok;
  });
}

export function markMovieWatchedStremio(
  authKey: string,
  meta: Meta,
  canonicalId: string,
  watched: boolean,
): Promise<boolean> {
  if (isNuvioProviderActive()) return Promise.resolve(true);
  const choice = { film: watched };
  return putWithState(
    authKey,
    meta,
    canonicalId,
    (_base, prev) => ({
      flaggedWatched: watched ? 1 : 0,
      timesWatched: watched ? Math.max(1, prev.timesWatched) : 0,
    }),
    undefined,
    undefined,
    (item, known) => keepChanges(authKey, item, { choice }, known),
    choice,
  );
}

/** This device's marks for a title, and whether the account is known to have it. */
export function episodeLists(
  authKey: string,
  metaId: string,
  canonicalId: string,
  scope: ReturnType<typeof manualScope>,
) {
  return {
    ...manualEpisodeKeys(metaId, undefined, scope),
    tickedAt: lastTickedAt(metaId, scope),
    known: accountHadTitle(authKey, canonicalId),
  };
}
type EpisodeLists = ReturnType<typeof episodeLists> & { held?: boolean };

/** The first round of syncing marks with 1 second after 1970: made at an unknown time. */
const isRealTime = (at: number): boolean => at >= Date.UTC(2000, 0, 1);

const timeOf = (value: unknown): number => {
  const at = typeof value === "number" ? value : Date.parse(String(value ?? ""));
  return isRealTime(at) ? at : 0;
};

/** When the account says the title was last watched, or 0. A time still to come is a wrong clock's. */
function knownWatchedAt(base: LibraryItem | null, now: number): number {
  const watched = timeOf(base?.state?.lastWatched);
  const changed = timeOf(base?._mtime);
  return watched && watched <= now ? watched : Math.min(changed || watched, now);
}

/** An episode can't have been watched before it came out: the newest of these, or 0. */
function releasedAt(videos: CinemetaVideo[] | undefined, watched: Set<string>, now: number): number {
  let last = 0;
  for (const video of videos ?? []) {
    if (!watched.has(`${video.season}:${video.episode ?? video.number}`)) continue;
    const at = timeOf(video.released);
    if (at <= now) last = Math.max(last, at);
  }
  return last;
}

/**
 * The later of what the account says and the person's last tick. This write also goes out when
 * marks only arrived from elsewhere. Calling that "watched now" put titles from long ago at the
 * front of Continue Watching on every device (BUG 991).
 */
function lastWatchedAt(
  base: LibraryItem | null,
  tickedAt: number,
  videos: CinemetaVideo[] | undefined,
  watched: Set<string>,
): string {
  const now = Date.now();
  const known = Math.max(knownWatchedAt(base, now), Math.min(timeOf(tickedAt), now));
  return new Date(known || releasedAt(videos, watched, now) || now).toISOString();
}

/**
 * Resolves `null` when the title is skipped on purpose, otherwise whether the write landed.
 * The lists are all of this device's marks for the title, and only what was unticked here since
 * the last write is taken off the account. With `chosen` they are just the episodes picked now.
 */
export async function setEpisodesWatchedStremio(
  authKey: string,
  meta: Meta,
  canonicalId: string,
  videos: CinemetaVideo[] | undefined,
  localWatched: Set<string>,
  localUnwatched: Set<string>,
  chosen = false,
  /** Whose lists these are. Another profile can be open by the time this is written. */
  scope = manualScope(),
  lists: () => EpisodeLists = () => episodeLists(authKey, meta.id, canonicalId, scope),
): Promise<boolean | null> {
  if (isNuvioProviderActive()) return null;
  return runWrite(lists, (current) =>
    writeEpisodes(
      authKey,
      meta,
      canonicalId,
      videos,
      localWatched,
      localUnwatched,
      chosen,
      scope,
      current,
    ),
  );
}

async function writeEpisodes(
  authKey: string,
  meta: Meta,
  canonicalId: string,
  videos: CinemetaVideo[] | undefined,
  localWatched: Set<string>,
  localUnwatched: Set<string>,
  chosen: boolean,
  scope: ReturnType<typeof manualScope>,
  lists: () => EpisodeLists,
): Promise<boolean | null> {
  if (ANIME_ID.test(meta.id) || meta.type === "anime") return null;
  if (/^tt\d+$/.test(meta.id) && !isDetectedAnime(meta.id)) {
    await detectAnimeForCw([{ _id: meta.id, type: "series" }]);
  }
  if (isDetectedAnime(meta.id)) return null;
  let marks: WaitingMarks | undefined;
  const choose = (): WaitingMarks => {
    // Asked now that it is this write's turn: another choice can have been made while it waited.
    const now = lists();
    const off = new Set([...now.unsent, ...(chosen ? localUnwatched : [])]);
    const on = [...localWatched];
    if (chosen) for (const key of on) off.delete(key);
    return {
      watched: chosen ? on : on.filter((key) => !now.unwatched.has(key)),
      unwatched: [...off],
      videos: videosForMarks(videos),
    };
  };
  // A refused write waits with its marks, so either way these are taken care of.
  const sent = (done: WaitingMarks) => {
    // After signing out the lists can already be another account's.
    if (!lists().held) noteUntickedSent(meta.id, done.unwatched, scope);
  };
  return putWithState(
    authKey,
    meta,
    canonicalId,
    async (base) => {
      marks = addMarks(waitingMarks(authKey, canonicalId), choose())!;
      return { watched: await joinMarks(base, marks) };
    },
    () => marks,
    sent,
    (item, known) => {
      const waiting = choose();
      keepChanges(authKey, item, { marks: waiting }, known);
      sent(waiting);
    },
    undefined,
    () => lists().known,
    (base) =>
      lastWatchedAt(
        base,
        chosen && localWatched.size > 0 ? Date.now() : (lists().tickedAt ?? 0),
        videos,
        localWatched,
      ),
  );
}
