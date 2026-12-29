import { useEffect, useMemo, useState } from "react";
import { setItemWithRecovery, freeStorageSpace } from "@/lib/storage-recovery";
import { rememberTakenOff } from "@/lib/tv-link/own-gone";
import { isOldReview, keepOldReview } from "./whose";
import type { SharedRating } from "@/lib/tv-link/own-lines";
import type { MyRating } from "./types";

const KEY = "harbor.ratings.v1";
const PROFILES_KEY = "harbor.profiles.v1";
const subs = new Set<() => void>();

type RatingMap = Record<string, MyRating>;

let memoryFallback: RatingMap | null = null;

function activeRatingsKey(): string {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return KEY;
    const s = JSON.parse(raw) as {
      profiles?: Array<{ id: string; settingsLinked?: boolean }>;
      activeId?: string | null;
    };
    const id = s.activeId;
    if (!id) return KEY;
    const p = s.profiles?.find((x) => x.id === id);
    if (!p || p.settingsLinked !== false) return KEY;
    return `harbor.ratings.${id}`;
  } catch {
    return KEY;
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("harbor:profiles-updated", () => {
    memoryFallback = null;
    for (const s of subs) s();
  });
}

function coerce(raw: unknown): MyRating | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.itemKey !== "string" || typeof e.score !== "number") return null;
  const mt = e.mediaType;
  const mediaType =
    mt === "movie" || mt === "series" || mt === "anime" || mt === "manga" ? mt : "movie";
  return {
    itemKey: e.itemKey,
    mediaType,
    score: e.score,
    review: typeof e.review === "string" && e.review ? e.review : undefined,
    spoiler: e.spoiler === true || undefined,
    title: typeof e.title === "string" ? e.title : "",
    poster: typeof e.poster === "string" ? e.poster : undefined,
    updatedAt: typeof e.updatedAt === "number" ? e.updatedAt : 0,
    ...(e.synced === true ? { synced: true } : {}),
    ...(typeof e.by === "string" ? { by: e.by } : {}),
    ...(e.unsent === true ? { unsent: true } : {}),
    ...(e.shared === true ? { shared: true } : {}),
    ...(e.oldReview === true ? { oldReview: true } : {}),
  };
}

function read(): RatingMap {
  if (memoryFallback) return { ...memoryFallback };
  try {
    const key = activeRatingsKey();
    const raw = localStorage.getItem(key) ?? (key !== KEY ? localStorage.getItem(KEY) : null);
    if (!raw) return {};
    const obj = JSON.parse(raw) as unknown;
    if (!obj || typeof obj !== "object") return {};
    const out: RatingMap = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const r = coerce(v);
      if (r) out[k] = r;
    }
    return out;
  } catch {
    return {};
  }
}

function write(map: RatingMap): boolean {
  const key = activeRatingsKey();
  const payload = JSON.stringify(map);
  let persisted = setItemWithRecovery(key, payload);
  if (!persisted) {
    freeStorageSpace();
    persisted = setItemWithRecovery(key, payload);
    if (!persisted) {
      memoryFallback = map;
      console.warn("[ratings] localStorage exhausted, holding ratings in memory only");
    } else {
      memoryFallback = null;
    }
  } else {
    memoryFallback = null;
  }
  for (const s of subs) s();
  return persisted;
}

function slimmed(map: RatingMap, dropReviews: boolean): RatingMap {
  const out: RatingMap = {};
  for (const [k, v] of Object.entries(map)) {
    out[k] = { ...v, poster: undefined, review: dropReviews ? undefined : v.review };
  }
  return out;
}

export function subscribeRatings(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function readRatings(): MyRating[] {
  return Object.values(read()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getRating(itemKey: string): MyRating | null {
  return read()[itemKey] ?? null;
}

export function setRatingLocal(r: MyRating): void {
  const map = read();
  map[r.itemKey] = r;
  write(map);
}

export function setRatingsLocalBulk(list: MyRating[]): boolean {
  if (list.length === 0) return true;
  const map = read();
  for (const r of list) map[r.itemKey] = r;
  if (write(map)) return true;
  if (write(slimmed(map, false))) return true;
  if (write(slimmed(map, true))) return true;
  memoryFallback = map;
  for (const s of subs) s();
  return false;
}

/** The server took these as they were at the time in `at`. One that was changed since still has to go. */
export function markRatingsSent(itemKeys: string[], at: ReadonlyMap<string, number>): void {
  const map = read();
  let changed = false;
  for (const itemKey of itemKeys) {
    const held = map[itemKey];
    if (!held?.unsent || held.updatedAt !== at.get(itemKey)) continue;
    map[itemKey] = { ...held, unsent: undefined, shared: true };
    changed = true;
  }
  if (changed) write(map);
}

export function removeRatingLocal(itemKey: string): void {
  const map = read();
  if (!(itemKey in map)) return;
  delete map[itemKey];
  write(map);
  rememberTakenOff(activeRatingsKey(), itemKey);
}

/** The ratings for the sync, or null when they can't be read: that is not the same as none. */
export function ratingsToSync(): { key: string; shared: boolean; held: MyRating[] } | null {
  if (memoryFallback) return null;
  const key = activeRatingsKey();
  try {
    const raw = localStorage.getItem(key) ?? localStorage.getItem(KEY) ?? "{}";
    const held: unknown = JSON.parse(raw);
    if (!held || typeof held !== "object" || Array.isArray(held)) return null;
    return { key, shared: key === KEY, held: readRatings() };
  } catch {
    return null;
  }
}

/** Scores another device gave or took off (null), with their times. A review here stays. */
export function placeSyncedRatings(
  changes: Record<string, { rating: SharedRating | null; at: number }>,
): boolean {
  const map = read();
  for (const [itemKey, { rating, at }] of Object.entries(changes)) {
    const held = map[itemKey];
    if (!rating) delete map[itemKey];
    else
      map[itemKey] = {
        ...held,
        itemKey,
        mediaType: rating.type,
        score: rating.score,
        title: rating.name || held?.title || "",
        updatedAt: at,
        synced: true,
        unsent: undefined,
      };
  }
  if (!setItemWithRecovery(activeRatingsKey(), JSON.stringify(map))) return false;
  for (const s of subs) s();
  return true;
}

/**
 * Takes over what the community server has for the account signed in now, and says what it still
 * has to get. `before` is what was here when the list was asked for: whatever changed since is
 * newer than the list.
 */
export function mergeServerRatings(
  list: MyRating[],
  before: MyRating[] = readRatings(),
  mine: (r: MyRating) => boolean = () => true,
): { toSend: MyRating[] } {
  const local = read();
  const was = new Map(before.map((r) => [r.itemKey, r.updatedAt]));
  const next: RatingMap = { ...local };
  const changed: MyRating[] = [];
  const serverKeys = new Set<string>();
  for (const r of list) {
    serverKeys.add(r.itemKey);
    const held = local[r.itemKey];
    if (was.get(r.itemKey) !== held?.updatedAt) continue;
    if (held && held.updatedAt > r.updatedAt) {
      // A later score from another device is not undone by the older one on the community server.
      if (held.synced) continue;
      if (held.unsent && mine(held)) {
        // The review there is this account's own, unlike one here that could be anybody's.
        const own = r.review && isOldReview(held);
        const kept = own
          ? { ...held, review: r.review, spoiler: r.spoiler, oldReview: undefined }
          : held;
        next[r.itemKey] = { ...kept, shared: true };
        changed.push(kept);
        continue;
      }
    }
    next[r.itemKey] = keepOldReview({ ...r, shared: true }, held);
  }
  write(next);
  // One the server had and no longer has was taken off on another device: it isn't sent again. It
  // stays here, since a list that was cut short looks the same.
  const missing = Object.values(local).filter(
    (r) => !serverKeys.has(r.itemKey) && !r.synced && (!r.shared || r.unsent) && mine(r),
  );
  return { toSend: [...changed, ...missing] };
}

export function useMyRatings(): MyRating[] {
  const [list, setList] = useState<MyRating[]>(readRatings);
  useEffect(() => {
    const tick = () => setList(readRatings());
    subs.add(tick);
    return () => {
      subs.delete(tick);
    };
  }, []);
  return list;
}

export function useRating(itemKey: string | undefined): MyRating | null {
  const list = useMyRatings();
  return useMemo(
    () => (itemKey ? (list.find((r) => r.itemKey === itemKey) ?? null) : null),
    [list, itemKey],
  );
}
