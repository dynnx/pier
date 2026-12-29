import { getRating, setRatingLocal, removeRatingLocal } from "./store";
import { fetchMyRatings, upsertRating, deleteRatingRemote } from "@/lib/social/ratings-api";
import type { MyRating, RatingTarget } from "./types";
import { isOldReview, keepOldReview, ownReview, whoRates } from "./whose";

/** Longest review a rating may carry. Shared so every review surface agrees. */
export const REVIEW_MAX = 4000;

// Requests may finish out of order (including from different rating surfaces). Only the
// latest operation for an item may update or restore the shared optimistic rating cache.
const ratingWriteVersions = new Map<string, number>();
function nextRatingWrite(itemKey: string): number {
  const version = (ratingWriteVersions.get(itemKey) ?? 0) + 1;
  ratingWriteVersions.set(itemKey, version);
  return version;
}
function isLatestRatingWrite(itemKey: string, version: number): boolean {
  return ratingWriteVersions.get(itemKey) === version;
}

function statusOf(e: unknown): number | undefined {
  return (e as { status?: number })?.status;
}

/** Without `extra` only the score changes: a review of one's own stays as it is. */
export async function rate(
  target: RatingTarget,
  score: number,
  extra?: { review?: string; spoiler?: boolean },
): Promise<void> {
  const version = nextRatingWrite(target.itemKey);
  const by = whoRates();
  const prev = getRating(target.itemKey);
  const text = extra ?? (prev && ownReview(prev) ? prev : undefined);
  let review = text?.review?.trim() || undefined;
  let spoiler = text?.spoiler || undefined;
  const old = !extra && isOldReview(prev) ? prev : null;
  const given: MyRating = {
    itemKey: target.itemKey,
    mediaType: target.mediaType,
    score,
    review,
    spoiler,
    title: target.title,
    poster: target.poster,
    // Later than what it replaces, also when that came from a clock that runs ahead.
    updatedAt: Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1),
    by,
    unsent: true,
    shared: prev?.by === by ? prev.shared : undefined,
  };
  const optimistic = keepOldReview(given, old);
  setRatingLocal(optimistic);
  try {
    if (old) {
      // When the account has a review there, that is its own, and it isn't wiped by a score.
      const there = (await fetchMyRatings()).find((r) => r.itemKey === target.itemKey);
      // Rated again, or somebody else signed in meanwhile: this one has had its turn.
      if (!isLatestRatingWrite(target.itemKey, version) || whoRates() !== by) return;
      review = there?.review;
      spoiler = there?.spoiler || undefined;
    }
    const saved = await upsertRating({ ...target, score, review, spoiler });
    if (isLatestRatingWrite(target.itemKey, version))
      setRatingLocal(
        keepOldReview(
          {
            ...saved,
            by,
            shared: true,
            updatedAt: Math.max(saved.updatedAt, optimistic.updatedAt),
          },
          old,
        ),
      );
  } catch (e) {
    const status = statusOf(e);
    if (
      isLatestRatingWrite(target.itemKey, version) &&
      status &&
      status >= 400 &&
      status < 500 &&
      status !== 429
    ) {
      if (prev) setRatingLocal(prev);
      else removeRatingLocal(target.itemKey);
    }
    throw e;
  }
}

export async function unrate(itemKey: string): Promise<void> {
  const version = nextRatingWrite(itemKey);
  const prev = getRating(itemKey);
  removeRatingLocal(itemKey);
  try {
    await deleteRatingRemote(itemKey);
  } catch (e) {
    if (prev && isLatestRatingWrite(itemKey, version)) setRatingLocal(prev);
    throw e;
  }
}
