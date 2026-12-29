import { keptPins } from "./kept-pin";

/** What keeps a child in, without the PIN. */
export type KidLimits = { age: number; curfewMinutes?: number | null };

/** Looser limits from another device, or none at all, that wait here for a grown-up. */
export type KidChanged = { kid: KidLimits | null };

type Kid = KidLimits & { changed?: KidChanged };
type Person = { isPrimary?: boolean; kid?: object | null; passwordHash?: string | null };

export function readKidChanged(raw: unknown): KidChanged | null {
  if (!raw || typeof raw !== "object" || !("kid" in raw)) return null;
  const kid = raw.kid as Partial<KidLimits> | null;
  if (kid === null) return { kid };
  if (typeof kid !== "object" || typeof kid.age !== "number") return null;
  const minutes = kid.curfewMinutes;
  return {
    kid: {
      age: kid.age,
      ...(typeof minutes === "number" || minutes === null ? { curfewMinutes: minutes } : null),
    },
  };
}

/** What the other devices know of this child. Limits that are only kept here are not news. */
export const kidElsewhere = <K extends Kid>(kid: K | null | undefined): KidLimits | null =>
  kid?.changed ? kid.changed.kid : (kid ?? null);

/** The child as it is once a grown-up lets the change in; null when it is no child any more. */
export function letKidChange<K extends Kid>(kid: K): Omit<K, "changed"> | null {
  const { changed, ...rest } = kid;
  if (!changed) return rest;
  return changed.kid && { ...rest, ...changed.kid };
}

/** Whether somebody here has a PIN that a child's limits stand behind. */
export const limitsHeld = (kid: { parentPinHash: string | null }, here: readonly Person[]) =>
  !!kid.parentPinHash ||
  here.some((one) => (one.isPrimary || !one.kid) && !!one.passwordHash) ||
  keptPins().length > 0;

/**
 * Limits as they arrive where a PIN keeps them: stricter ones count at once, looser ones wait.
 * Otherwise one device without a PIN would take them off everywhere.
 */
export function holdLimits<K extends Kid>(kid: K, there: KidLimits | null): K {
  const { changed: _, ...rest } = kid;
  if (!there) return { ...rest, changed: { kid: null } } as K;
  const time = (minutes: number | null | undefined) => minutes ?? Infinity;
  const here = kid.curfewMinutes ?? null;
  const curfewMinutes =
    there.curfewMinutes !== undefined && time(there.curfewMinutes) < time(here)
      ? there.curfewMinutes
      : here;
  const age = Math.min(kid.age, there.age);
  const looser =
    age !== there.age ||
    (there.curfewMinutes !== undefined && (there.curfewMinutes ?? null) !== curfewMinutes);
  return {
    ...rest,
    age,
    curfewMinutes,
    ...(looser ? { changed: { kid: { ...there } } } : null),
  } as K;
}
