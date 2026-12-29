import { autoDlList, recordGrab, releaseGrab } from "@/lib/auto-download";
import { durableSetItem } from "@/lib/durable-store";
import {
  downloadById,
  subscribeDownloads,
  type DownloadItem,
} from "@/lib/download/downloads-store";
import { savedItems, savesOnServer } from "@/lib/server/saved";

/** A download a rule started, followed until it is saved, stopped by hand or given up on. */
type Attempt = {
  key: string;
  ruleId: string;
  label: string;
  downloadId: string;
  /** How often this episode's download has failed so far. */
  failures: number;
  /** Set once it failed: the episode is free for the rule again from this moment on. */
  retryAt: number | null;
  /** The user paused it, so closing Pier is no reason to start it again. */
  paused: boolean;
};

const KEY = "harbor.auto-download.v1.attempts";
const HOUR = 60 * 60_000;
/** The next check tries again, then it waits longer. After the last one the rule gives up. */
export const RETRY_WAITS_MS: readonly number[] = [0, 2 * HOUR, 8 * HOUR];

let attempts: Attempt[] | null = null;

function load(): Attempt[] {
  if (attempts) return attempts;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    attempts = (Array.isArray(parsed) ? parsed : []).filter(
      (a): a is Attempt =>
        !!a &&
        typeof a.key === "string" &&
        typeof a.ruleId === "string" &&
        typeof a.downloadId === "string" &&
        typeof a.failures === "number",
    );
  } catch {
    attempts = [];
  }
  return attempts;
}

function save(next: Attempt[]): void {
  attempts = next;
  durableSetItem(KEY, JSON.stringify(next));
}

export function trackAttempt(
  ruleId: string,
  key: string,
  label: string,
  downloadId: string,
  failures: number,
): void {
  save([
    ...load().filter((a) => a.key !== key),
    { key, ruleId, label, downloadId, failures, retryAt: null, paused: false },
  ]);
  settleAttempts();
}

/** The failed download this episode is tried again for, if there is one. */
export function failedAttempt(key: string): Attempt | null {
  return load().find((a) => a.key === key && a.retryAt != null) ?? null;
}

export function waitsForRetry(key: string, now = Date.now()): boolean {
  const failed = failedAttempt(key);
  return failed != null && now < failed.retryAt!;
}

/**
 * Lets go of the failed row before it is cleared away for the next try. The failures stay, so a
 * try that can't even start neither starts the count over nor asks the user again.
 */
export function releaseRow(key: string): void {
  save(load().map((a) => (a.key === key ? { ...a, downloadId: "" } : a)));
}

function settle(attempt: Attempt, item: DownloadItem | null): Attempt | null {
  const status = item?.status;
  if (attempt.retryAt != null) {
    if (attempt.downloadId === "") return attempt;
    if (status === "error" || status === "interrupted") return attempt;
    // Started again by hand, or cleared away: either way the rule leaves this episode alone.
    recordGrab(attempt.ruleId, attempt.key, attempt.label);
    return status === "downloading" || status === "paused" ? { ...attempt, retryAt: null } : null;
  }
  if (status === "downloading" || status === "paused") {
    const paused = status === "paused";
    return paused === attempt.paused ? attempt : { ...attempt, paused };
  }
  if (status !== "error" && status !== "interrupted") return null;
  if (status === "interrupted" && attempt.paused) return null;
  const wait = RETRY_WAITS_MS[attempt.failures];
  if (wait == null) return null;
  releaseGrab(attempt.ruleId, attempt.key);
  return { ...attempt, failures: attempt.failures + 1, retryAt: Date.now() + wait };
}

/** Gives a rule its episode back when the download it started did not work out. */
export function settleAttempts(): void {
  const current = load();
  if (current.length === 0) return;
  // The browser gets the server's list a moment after it opens.
  if (savesOnServer() && savedItems().length === 0) return;
  const rules = new Set(autoDlList().map((rule) => rule.id));
  const next = current.flatMap((attempt) =>
    rules.has(attempt.ruleId) ? (settle(attempt, downloadById(attempt.downloadId)) ?? []) : [],
  );
  if (next.length !== current.length || next.some((a, i) => a !== current[i])) save(next);
}

export function watchAttempts(): () => void {
  const check = () => {
    try {
      settleAttempts();
    } catch {
      /* storage refused: the next change tries again */
    }
  };
  const unsubscribe = subscribeDownloads(check);
  check();
  return unsubscribe;
}
