import { currentAuthor } from "@/lib/theme-auth";
import type { MyRating } from "./types";

// Profiles with shared settings share one list of ratings, and one profile can sign in with
// another community account later. So each rating says who gave it, and only that account may
// publish it.

function profileState(): { profiles?: unknown[]; activeId?: unknown } {
  try {
    return JSON.parse(localStorage.getItem("harbor.profiles.v1") ?? "{}") ?? {};
  } catch {
    return {};
  }
}

const signedOut = (): string => `profile:${String(profileState().activeId ?? "")}`;

/** Who gives a rating now: the community account, or this profile while it is signed out. */
export function whoRates(): string {
  return currentAuthor()?.id ?? signedOut();
}

/**
 * Whether the account signed in now may publish this rating. One given in this profile before it
 * signed in counts. One from before ratings had a name could be anybody's, so it doesn't.
 */
export function mayPublish(r: MyRating): boolean {
  return r.by != null && (r.by === whoRates() || r.by === signedOut());
}

/**
 * Whether nobody can say who wrote this review: it is from before ratings had a name, and there is
 * more than one profile. It stays on this device, but goes out under nobody's account.
 */
export function isOldReview(r: MyRating | null | undefined): boolean {
  if (!r?.review) return false;
  return r.oldReview ?? (r.by == null && (profileState().profiles?.length ?? 0) > 1);
}

/** Whether the review on this rating was written by whoever rates now. */
export function ownReview(r: MyRating): boolean {
  return !isOldReview(r) && (r.by == null || mayPublish(r));
}

/** `next` takes the place of `held`. An old review is not lost with it; one the server has counts. */
export function keepOldReview(next: MyRating, held: MyRating | null | undefined): MyRating {
  if (next.review || !held || !isOldReview(held)) return next;
  return { ...next, review: held.review, spoiler: held.spoiler, oldReview: true };
}
