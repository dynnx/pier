import {
  activeProfileIsPrimary,
  activeScopedProfileId,
  isNuvioProviderActive,
  profilesHere,
} from "@/lib/active-profile-id";
import { SPLIT_KEY } from "./restore-shared";

/**
 * Thumbs, "Not interested", Skip and the taste made from them are kept per profile. They used to
 * be one list for everybody. That list stays where it was: a profile from that time goes on from
 * it until it makes a change of its own, so nobody loses a thumb. A profile made later starts empty.
 */
function splitAt(): number {
  try {
    const known = Number(localStorage.getItem(SPLIT_KEY));
    if (known > 0) return known;
    const now = Date.now();
    localStorage.setItem(SPLIT_KEY, String(now));
    return now;
  } catch {
    return Infinity;
  }
}
splitAt();

function fromTheSharedTime(id: string): boolean {
  if (id === "default" || isNuvioProviderActive() || activeProfileIsPrimary()) return true;
  const made = profilesHere().find((profile) => profile.id === id)?.createdAt;
  return typeof made !== "number" || made <= splitAt();
}

/** Where the active profile keeps its own list. */
export const ownKey = (base: string): string => `${base}.${activeScopedProfileId()}`;

/** The active profile's list, or the shared one it goes on from. */
export function readOwn(base: string, olderBase?: string): string | null {
  const own = localStorage.getItem(ownKey(base));
  if (own != null) return own;
  if (!fromTheSharedTime(activeScopedProfileId())) return null;
  return (
    // Kept while there were no profiles yet.
    (activeProfileIsPrimary() ? localStorage.getItem(`${base}.default`) : null) ??
    localStorage.getItem(base) ??
    (olderBase ? localStorage.getItem(olderBase) : null)
  );
}

/** Calls back when another profile takes over. */
export function onProfileSwitch(job: () => void): void {
  if (typeof window === "undefined" || !window.addEventListener) return;
  for (const name of [
    "harbor:active-profile-changed",
    "harbor:nuvio-profile-changed",
    "harbor:account-provider-changed",
  ])
    window.addEventListener(name, job);
}
