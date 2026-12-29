import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { activeProfileId, getNuvioActiveSlot, isNuvioProviderActive } from "./active-profile-id";

type Held = {
  activeId?: string | null;
  profiles?: Array<{ id?: string; isPrimary?: boolean; kid?: unknown }>;
};
type NuvioHeld = { profiles?: Array<{ profile_index?: number; is_kids?: boolean }> };

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

/** Nuvio can call a profile a child's before this device has any settings for it. */
export function nuvioSaysChild(slot: number): boolean {
  const nuvio = read("harbor.nuvio.state.v1") as NuvioHeld | null;
  const places = Array.isArray(nuvio?.profiles) ? nuvio.profiles : [];
  return slot !== 1 && places.some((one) => one?.profile_index === slot && one.is_kids === true);
}

/**
 * Whether a child's profile is open now, one of Pier's or one of Nuvio's. The first is never a
 * child's. With an id: whether that one of Pier's is a child's, when Pier's are in use.
 */
export function childIsOpen(id?: string): boolean {
  if (isNuvioProviderActive()) {
    const slot = getNuvioActiveSlot();
    if (slot === 1) return false;
    const kid = read(`harbor.nuvio.kid.${slot}`);
    // `false`: turned off here by a grown-up, whatever Nuvio says (kid-lock.ts).
    if (kid || kid === false) return !!kid;
    return nuvioSaysChild(slot);
  }
  const held = read("harbor.profiles.v1") as Held | null;
  const profiles = Array.isArray(held?.profiles) ? held.profiles : [];
  const open = profiles.find((one) => one?.id === (id ?? held?.activeId));
  return !!open?.kid && !open.isPrimary;
}

const CHANGES = [
  "harbor:profiles-updated",
  "harbor:active-profile-changed",
  "harbor:nuvio-profile-changed",
  "harbor:nuvio-state-changed",
  "harbor:nuvio-profiles-updated",
  "harbor:account-provider-changed",
  "harbor:settings-changed",
  "storage",
];
/** Tells when who is here, or what is saved for them, may have changed. */
export function subscribeWhoIsHere(tell: () => void): () => void {
  for (const name of CHANGES) window.addEventListener(name, tell);
  return () => {
    for (const name of CHANGES) window.removeEventListener(name, tell);
  };
}

/** childIsOpen for a page. It turns only once the change is saved, so what a page then asks for is
 * asked for the right person. */
export function useChildOpen(): boolean {
  return useSyncExternalStore(subscribeWhoIsHere, () => childIsOpen());
}

/** Who Pier is open for: the profile, and whether it is a child's. Signing in changes nothing here. */
export function whoIsHere(): string {
  const id = isNuvioProviderActive() ? `nuvio-${getNuvioActiveSlot()}` : activeProfileId();
  return `${childIsOpen() ? "child" : "grown-up"}:${id}`;
}

export function useWhoIsHere(): string {
  return useSyncExternalStore(subscribeWhoIsHere, whoIsHere);
}

const profileOf = (who: string): string => who.slice(who.indexOf(":") + 1);

/**
 * Runs once somebody else is here, or the open profile became a child's: then nobody `switched`.
 * Nor did anybody when no profile was open before.
 */
export function useOnSomebodyElse(run: (switched: boolean) => void): void {
  const who = useWhoIsHere();
  const before = useRef(who);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (before.current === who) return;
    const last = profileOf(before.current);
    const switched = last !== "default" && last !== profileOf(who);
    before.current = who;
    latest.current(switched);
  }, [who]);
}

/** Asks whether the one it was made for is still here, for what is only done later. */
export function useStillMine(): () => boolean {
  const who = useWhoIsHere();
  return useCallback(() => whoIsHere() === who, [who]);
}

/** Whether the one who opened this page is still here. What it starts by itself is only for them. */
export function useSameAsAtStart(): boolean {
  const who = useWhoIsHere();
  const [first] = useState(who);
  return who === first;
}
