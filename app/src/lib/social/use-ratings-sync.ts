import { useEffect, useRef } from "react";
import { captureSessionScope, currentAuthor, subscribeAuthor } from "@/lib/theme-auth";
import { fetchMyRatings, upsertRating } from "./ratings-api";
import { getRating, mergeServerRatings, readRatings, setRatingLocal } from "@/lib/ratings/store";
import type { MyRating } from "@/lib/ratings/types";
import { isOldReview, keepOldReview, mayPublish, whoRates } from "@/lib/ratings/whose";

const PUSH_BUDGET = 45;
const PUSH_GAP_MS = 1100;

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

async function pushUnsent(list: MyRating[], stopped: () => boolean): Promise<void> {
  const queue = list.slice(0, PUSH_BUDGET);
  for (const r of queue) {
    if (stopped()) return;
    const asItWas = () => {
      const held = getRating(r.itemKey);
      return held?.updatedAt === r.updatedAt ? held : null;
    };
    // Changed or taken off on the way: that change does its own sending.
    if (!asItWas()) continue;
    try {
      const by = whoRates();
      const saved = await upsertRating({
        itemKey: r.itemKey,
        mediaType: r.mediaType,
        title: r.title,
        poster: r.poster,
        score: r.score,
        // The merge has put a review from the server in its place, so nothing there is wiped.
        review: isOldReview(r) ? undefined : r.review,
        spoiler: isOldReview(r) ? undefined : r.spoiler,
      });
      if (stopped()) return;
      // Also when it was given while signed out: from now on it is this account's.
      const held = asItWas();
      if (held) {
        const updatedAt = Math.max(saved.updatedAt, held.updatedAt);
        setRatingLocal(keepOldReview({ ...saved, by, shared: true, updatedAt }, held));
      }
    } catch (e) {
      const status = (e as { status?: number })?.status ?? 0;
      if (status === 429) return;
      // Refused for good: the one the server has counts again, and it isn't tried every time.
      const held = asItWas();
      if (!stopped() && held?.shared && [400, 404, 413, 422].includes(status))
        setRatingLocal({ ...held, unsent: undefined });
    }
    await sleep(PUSH_GAP_MS);
  }
}

/**
 * Takes this account's ratings over and publishes its own that are missing there. Stops when
 * somebody else is signed in or another profile is opened on the way.
 */
export async function syncRatings(cancelled: () => boolean): Promise<void> {
  const author = currentAuthor();
  if (!author?.handle) return;
  const same = captureSessionScope();
  const stopped = () => cancelled() || !same();
  try {
    const before = readRatings();
    const server = await fetchMyRatings();
    if (!stopped()) {
      const list = server.map((r) => ({ ...r, by: author.id }));
      await pushUnsent(mergeServerRatings(list, before, mayPublish).toSend, stopped);
    }
  } catch (e) {
    if (!stopped()) throw e;
  }
  // Changed on the way: now the turn of who is here.
  if (!cancelled() && !same()) await syncRatings(cancelled);
}

export function useRatingsSync(): void {
  const busy = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!currentAuthor()?.handle || busy.current) return;
      busy.current = true;
      try {
        await syncRatings(() => cancelled);
      } catch {
        /* ignore */
      } finally {
        busy.current = false;
      }
    };
    void load();
    const off = subscribeAuthor(() => void load());
    return () => {
      cancelled = true;
      off();
    };
  }, []);
}
