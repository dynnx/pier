import { activeProfileId } from "@/lib/active-profile-id";
import type { PmdbTarget } from "./types";

const KEY = "harbor.publicmetadb.pendingresume.v1";
const MAX = 20;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type PendingResume = {
  key: string;
  target: PmdbTarget;
  positionMs: number;
  runtimeMs: number;
  at: number;
  playbackId?: string;
  watchedAt?: string;
};

/** "refused": the service can't accept this one, now or later. That says nothing about the others. */
export type SendResult = boolean | "refused";

export type ResumeFlushDeps = {
  hasSession: () => boolean;
  save: (snapshot: PendingResume) => Promise<SendResult>;
  /**
   * The keys of places the service has something newer for, and of those whose title it could not
   * look up just now, which wait for another round. Throws when the service's list can't be read.
   */
  superseded?: (waiting: PendingResume[]) => Promise<{ newer: Set<string>; unsure: Set<string> }>;
};

export function pendingResumeKey(target: PmdbTarget): string {
  const id =
    target.tmdb_id != null
      ? `tmdb:${target.tmdb_id}`
      : `${target.id_type ?? "?"}:${target.id_value ?? "?"}`;
  return `${target.media_type}|${id}|${target.season ?? ""}|${target.episode ?? ""}`;
}

let generation = 0;
function storageKey(profile = activeProfileId()): string {
  return `${KEY}.${profile}`;
}

export function clearPendingResumes(): void {
  generation += 1;
  try {
    localStorage.removeItem(storageKey());
  } catch {
    /* ignore unavailable storage */
  }
}

function validTarget(t: PmdbTarget | undefined | null): t is PmdbTarget {
  if (!t || typeof t !== "object") return false;
  return t.media_type === "movie" || t.media_type === "tv";
}

function load(profile?: string): PendingResume[] {
  try {
    const raw = localStorage.getItem(storageKey(profile));
    const parsed = raw ? (JSON.parse(raw) as PendingResume[]) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p) =>
        p &&
        typeof p.key === "string" &&
        validTarget(p.target) &&
        Number.isFinite(p.positionMs) &&
        Number.isFinite(p.runtimeMs) &&
        (p.runtimeMs as number) > 0 &&
        typeof p.at === "number",
    );
  } catch {
    return [];
  }
}

function save(list: PendingResume[], profile?: string): void {
  try {
    localStorage.setItem(storageKey(profile), JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* ignore */
  }
}

export function listPendingResumes(): PendingResume[] {
  return load();
}

function sameSnapshot(a: PendingResume, b: PendingResume): boolean {
  return (
    a.key === b.key &&
    a.at === b.at &&
    a.positionMs === b.positionMs &&
    a.runtimeMs === b.runtimeMs &&
    a.playbackId === b.playbackId
  );
}

export function removePendingResume(key: string, expected?: PendingResume): void {
  // A request can finish after the same title has newer progress in the outbox.
  save(load().filter((p) => p.key !== key || (expected != null && !sameSnapshot(p, expected))));
}

/** With a `profile`: it waits for that person and goes out once their profile is open again. */
export function recordPendingResume(
  target: PmdbTarget,
  positionMs: number,
  runtimeMs: number,
  at: number = Date.now(),
  playback?: Pick<PendingResume, "playbackId" | "watchedAt">,
  profile?: string,
): string | null {
  if (!validTarget(target)) return null;
  if (!Number.isFinite(positionMs) || !Number.isFinite(runtimeMs) || runtimeMs <= 0) return null;
  if (!Number.isFinite(at)) return null;
  const key = pendingResumeKey(target);
  const next: PendingResume = {
    key,
    target,
    positionMs: Math.round(positionMs),
    runtimeMs: Math.round(runtimeMs),
    at,
    ...playback,
  };
  const rest = load(profile).filter((p) => {
    if (p.key !== key) return true;
    // Newest write wins: a stale retry must not clobber fresher progress.
    return p.at > at;
  });
  if (rest.some((p) => p.key === key)) return key;
  save([next, ...rest], profile);
  return key;
}

let flushDeps: ResumeFlushDeps | null = null;

const sending = new Map<string, Promise<SendResult>>();

async function sendPendingResume(
  snapshot: PendingResume,
  send: ResumeFlushDeps["save"],
): Promise<SendResult> {
  const owner = storageKey();
  const started = generation;
  const id = JSON.stringify([
    owner,
    started,
    snapshot.key,
    snapshot.at,
    snapshot.positionMs,
    snapshot.runtimeMs,
    snapshot.playbackId,
  ]);
  const current = sending.get(id);
  if (current) return current;

  const request = (async () => {
    try {
      const ok = await send(snapshot);
      if (ok === true && owner === storageKey() && started === generation) {
        removePendingResume(snapshot.key, snapshot);
      }
      return ok;
    } catch {
      return false;
    }
  })();
  sending.set(id, request);
  try {
    return await request;
  } finally {
    sending.delete(id);
  }
}

export function retainPendingCompletion(snapshot: PendingResume, watchedAt: string): void {
  const items = load();
  const current = items.find((item) => sameSnapshot(item, snapshot));
  if (current && current.watchedAt !== watchedAt) {
    current.watchedAt = watchedAt;
    save(items);
  }
}

export async function syncPendingResume(
  target: PmdbTarget,
  positionMs: number,
  runtimeMs: number,
  send: ResumeFlushDeps["save"],
  playback?: Pick<PendingResume, "playbackId" | "watchedAt">,
): Promise<boolean> {
  const at = Date.now();
  const key = recordPendingResume(target, positionMs, runtimeMs, at, playback);
  if (!key) return false;
  const result = await sendPendingResume(
    {
      key,
      target,
      at,
      positionMs: Math.round(positionMs),
      runtimeMs: Math.round(runtimeMs),
      ...playback,
    },
    send,
  );
  return result === true;
}

export async function flushPendingResumes(
  deps?: ResumeFlushDeps,
): Promise<{ flushed: number; remaining: number }> {
  const d = deps ?? flushDeps;
  if (!d || !d.hasSession()) return { flushed: 0, remaining: load().length };
  const owner = storageKey();
  const started = generation;
  const stillOwned = () => owner === storageKey() && started === generation && d.hasSession();
  const now = Date.now();

  // Expired entries can never succeed usefully; drop them without network.
  const fresh = load().filter((p) => now - p.at < TTL_MS);
  if (fresh.length !== load().length) save(fresh);

  // Another device may have gone further since. Unknown is not the same as nothing newer.
  let elsewhere = { newer: new Set<string>(), unsure: new Set<string>() };
  if (d.superseded && fresh.length > 0) {
    try {
      elsewhere = await d.superseded(fresh);
    } catch {
      return { flushed: 0, remaining: load().length };
    }
  }

  let flushed = 0;
  for (const p of fresh) {
    if (!stillOwned()) break;
    const current = load().find((item) => sameSnapshot(item, p));
    if (!current) continue;
    if (elsewhere.unsure.has(p.key)) continue;
    if (elsewhere.newer.has(p.key)) {
      removePendingResume(p.key, p);
      continue;
    }
    const result = await sendPendingResume(current, d.save);
    if (!stillOwned() || result === false) break;
    if (result === true) flushed += 1;
  }
  return { flushed, remaining: load().length };
}

let onlineArmed = false;

export function armOnlineFlush(deps: ResumeFlushDeps): () => void {
  flushDeps = deps;
  if (typeof window === "undefined") return () => {};
  const onOnline = () => {
    void flushPendingResumes().catch(() => {});
  };
  if (!onlineArmed) {
    onlineArmed = true;
    window.addEventListener("online", onOnline);
    return () => {
      onlineArmed = false;
      window.removeEventListener("online", onOnline);
    };
  }
  window.addEventListener("online", onOnline);
  return () => window.removeEventListener("online", onOnline);
}
