/** Where Pier keeps what it allows the child with this Nuvio profile. */
export const nuvioKidKey = (slot: number | string): string => `harbor.nuvio.kid.${slot}`;

/**
 * Keeps what a grown-up chose in Pier for a Nuvio profile. `child` is what Nuvio itself says: turned
 * off here over that, it stays off (`false`) until Nuvio has said something else.
 */
export function keepNuvioKid(slot: number, kid: object | null, child = false): void {
  if (kid && slot !== 1) localStorage.setItem(nuvioKidKey(slot), JSON.stringify(kid));
  else if (child && slot !== 1) localStorage.setItem(nuvioKidKey(slot), "false");
  else localStorage.removeItem(nuvioKidKey(slot));
}

/** The parent PIN (its hash) that a kid's profile asks for before it gives way to another one. */
export function kidLockOf(
  profile:
    { isPrimary?: boolean; kid?: { parentPinHash: string | null } | null } | null | undefined,
): string | null {
  return profile && !profile.isPrimary ? (profile.kid?.parentPinHash ?? null) : null;
}

/**
 * A kid's profile that has a parent PIN on another device and was open when this one heard of it.
 * Until a grown-up sets one here, from their own profile, it gives way only to a grown-up's profile
 * and its limits stay. One that waits for its PIN before it opens (`pinNeeded`) was never entered,
 * so here it is free to leave. Where a grown-up has a PIN, that one comes first (grown-up-pin.ts).
 */
export function kidPinAwaited(
  profile:
    | {
        isPrimary?: boolean;
        kid?: { parentPinHash: string | null; pinWanted?: boolean } | null;
      }
    | null
    | undefined,
): boolean {
  const kid = profile && !profile.isPrimary ? profile.kid : null;
  return !!kid && !kid.parentPinHash && kid.pinWanted === true;
}

/** The same for a Nuvio profile, whose kid settings Pier keeps apart. The first one is never a kid's. */
export function nuvioKidLock(slot: number): string | null {
  if (slot === 1) return null;
  try {
    const kid = JSON.parse(localStorage.getItem(nuvioKidKey(slot)) ?? "null");
    return typeof kid?.parentPinHash === "string" && kid.parentPinHash ? kid.parentPinHash : null;
  } catch {
    return null;
  }
}

/** The open Nuvio profile is gone, and the one in its place is not for whoever sits there. */
export const NUVIO_PROFILE_GONE = "harbor:nuvio-profile-gone";

/** `unlocked`: the target's own PIN was typed. `parent`: the PIN of the kid's profile being left was. */
export type SwitchOptions = { unlocked?: boolean; parent?: boolean };

/**
 * `id`: the profile to open next. `limits`: someone wants to change what the kid's profile allows;
 * `change` does it, once a PIN was given for it. It is told whose.
 */
export type KidExitRequest =
  { id: string; unlocked: boolean } | { limits: true; change: (who?: string | null) => void };
const EVENT = "harbor:kid-exit";

/**
 * Someone wants out of a kid's profile, from this screen or from a paired phone, or wants to change
 * what only a parent may: ask a parent here.
 */
export function askParentToSwitch(request: KidExitRequest): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: request }));
}

export function onKidExitAsked(listener: (request: KidExitRequest) => void): () => void {
  const heard = (event: Event) => listener((event as CustomEvent<KidExitRequest>).detail);
  window.addEventListener(EVENT, heard);
  return () => window.removeEventListener(EVENT, heard);
}
