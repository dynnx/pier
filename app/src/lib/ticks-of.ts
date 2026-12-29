import { activeProfileId, stremioProfileId } from "@/lib/active-profile-id";
import { persistCritical, waitingItem } from "@/lib/storage-recovery";
import { accountOfTwo, borrows } from "@/lib/tv-link/borrowed";

/**
 * Whose watched ticks are read and written. Somebody who uses another person's Stremio account sees
 * and changes the ticks of that person. Their own are kept as well, for their other devices and for
 * when that ends, and nobody sees those meanwhile.
 */
let own: string | null = null;

export const ticksProfile = (): string => own ?? stremioProfileId();

/** Nothing on screen changes then, so nobody has to be told. */
export const onOwnTicks = (): boolean => own !== null;

function withOwnTicks<T>(work: () => T): T {
  own = activeProfileId();
  try {
    return work();
  } finally {
    own = null;
  }
}

/** For what the sync reads and writes: always the ticks of the open profile itself. */
export const forSync = <T>(work: () => T): T => (borrows("account") ? withOwnTicks(work) : work());

/** What a person ticks or unticks in somebody else's account is theirs too. */
export function alsoOnOwnTicks(work: () => void): void {
  if (own !== null || !borrows("account")) return;
  try {
    withOwnTicks(work);
  } catch {
    // What is on screen is saved.
  }
}

const SHARED = "harbor.seen.shared.v1.";

/**
 * Ticks that came from an account somebody else here uses too, by the name they are kept under. Only
 * counts while the tick is still the service's: ticking it by hand makes it one's own.
 */
export function sharedTicks(profile: string): ReadonlySet<string> {
  try {
    const held: unknown = JSON.parse(waitingItem(SHARED + profile) ?? "[]");
    return new Set(Array.isArray(held) ? held.filter((name) => typeof name === "string") : []);
  } catch {
    return new Set();
  }
}

/** The same for the open profile, and none while nobody else here uses its account. */
export const sharedHere = (): ReadonlySet<string> =>
  accountOfTwo() ? sharedTicks(ticksProfile()) : new Set();

/** A film is compared without the kind in front of its id; an episode is "id|season|episode". */
const keptAs = (name: string): string =>
  name.includes("|") ? name : name.replace(/^(movie|tmdb|series):/, "").trim();

/** To call before ticks from the account of the open profile are put here. */
export function noteFromAccount(names: string[]): void {
  const profile = stremioProfileId();
  // The owner of the account is told by their own profile what came from it.
  if (!profile || names.length === 0 || borrows("account")) return;
  const held = sharedTicks(profile);
  const next = new Set(held);
  const shared = accountOfTwo();
  for (const name of names.map(keptAs))
    if (shared) next.add(name);
    else next.delete(name);
  if (next.size === held.size) return;
  persistCritical(SHARED + profile, JSON.stringify([...next]));
}
