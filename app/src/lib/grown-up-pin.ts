import { leaveOwner } from "./cloud/arrived";
import { keptPins, type KeptPin } from "./kept-pin";
import { askParentToSwitch, kidLockOf, type SwitchOptions } from "./kid-lock";
import { keptNuvioPins } from "./nuvio/kept-pin";
import { verifyNuvioPinHash } from "./nuvio/pin-hash";
import { hasPin, pinIsNeeded } from "./pin-needed";
import { anyPinCheck, pinCheck, pinOr, type PinCheck } from "./pin-tries";

type Person = {
  id: string;
  name: string;
  isPrimary?: boolean;
  passwordHash?: string | null;
  kid?: object | null;
};

const grownUp = (one: Person | null | undefined) => !!one && (one.isPrimary === true || !one.kid);

export type GrownUpCheck = {
  /** A grown-up's profile is open. What belongs to a kid is never changed from a kid's own. */
  here: boolean;
  /** Nobody who could be asked has a PIN on this device. */
  noPins: boolean;
  /** Whose PIN has to come first; null when nothing is to be asked. */
  ask: GrownUpPin | null;
};

/** `names`: whose PIN it is. Empty for a parent PIN, which is nobody's in particular. */
export type GrownUpPin = {
  names: string[];
  /** The profile here whose PIN was typed. Null for one that is nobody's here any more. */
  who?: () => string | null;
  verify:
    | PinCheck
    | (((pin: string) => Promise<{ ok: boolean; message?: string }>) & { wait: () => number });
};

type CheckFor = (able: Person[]) => GrownUpPin["verify"];

/**
 * Any grown-up's PIN, also when one of them is here; null while none of them has one. `kept`: PINs
 * that count while none of the grown-ups here has one. Among Nuvio's people those of their own account
 * do, and never these.
 */
export function anyGrownUpPin(
  profiles: readonly Person[],
  checkFor: CheckFor = (able) => anyPinCheck(able.map((one) => one.passwordHash!)),
  kept: readonly KeptPin[] = [],
): GrownUpPin | null {
  const able = profiles.filter((one) => grownUp(one) && hasPin(one));
  if (able.length > 0) {
    const verify = checkFor(able);
    const who = () => ("fits" in verify && able[verify.fits?.() ?? -1]?.id) || null;
    return { names: able.map((one) => one.name), who, verify };
  }
  const nuvio = profiles.some((one) => one.id.startsWith("nuvio-"));
  const left = !nuvio ? kept : profiles.every(grownUp) ? [] : keptNuvioPins();
  if (left.length === 0) return null;
  const hashes = left.map((one) => one.passwordHash);
  const verify = anyPinCheck(hashes, nuvio ? verifyNuvioPinHash : undefined);
  return { names: left.map((one) => one.name), verify };
}

/**
 * What stands in for a grown-up's PIN while none of them has one: the parent PIN of this kid, or of
 * another where this one has none. Never the PIN a kid's profile opens with.
 */
export function parentPinFor(
  profiles: readonly { isPrimary?: boolean; kid?: { parentPinHash: string | null } | null }[],
  kid: { parentPinHash: string | null } | null | undefined,
): GrownUpPin | null {
  const hashes = kid?.parentPinHash
    ? [kid.parentPinHash]
    : profiles.flatMap((one) => kidLockOf(one) ?? []);
  return hashes.length > 0 ? { names: [], verify: anyPinCheck([...new Set(hashes)]) } : null;
}

type Child = Person & { kid?: { parentPinHash: string | null } | null };

/**
 * What a child without a parent PIN on this device is asked for before its profile gives way to
 * another one or its age changes, also while that PIN is still awaited: any grown-up's PIN. Null while none of them has
 * one, so nobody is locked in.
 */
export function leavePin(
  profiles: readonly Person[],
  leaving: Child | null | undefined,
  checkFor?: CheckFor,
): GrownUpPin | null {
  if (!leaving?.kid || grownUp(leaving) || leaving.kid.parentPinHash) return null;
  return anyGrownUpPin(profiles, checkFor, leaving.id.startsWith("nuvio-") ? [] : keptPins());
}

/**
 * What gives a child more time today: its parent PIN, or the PIN of any grown-up on this device.
 * Never the PIN its own profile opens with. Null while there is neither. `parent`: the parent PIN is
 * one of them; `names` are the others.
 */
export function moreTimePin(
  profiles: readonly Person[],
  child: Child,
  checkFor?: CheckFor,
): (GrownUpPin & { parent: boolean }) | null {
  const parent = child.kid?.parentPinHash;
  const kept = child.id.startsWith("nuvio-") ? [] : keptPins();
  const others = anyGrownUpPin(profiles, checkFor, kept);
  if (!parent) return others && { ...others, parent: false };
  if (!others) return { names: [], parent: true, verify: pinCheck(parent) };
  return { names: others.names, parent: true, verify: pinOr(parent, others.verify) };
}

/** Whether that PIN is still to be asked for. The own PIN of the grown-up who is chosen will do. */
export function leaveAsks(
  profiles: readonly Person[],
  leaving: Child | null | undefined,
  target: Person | null | undefined,
  opts?: SwitchOptions,
): boolean {
  if (opts?.parent || !target || target.id === leaving?.id) return false;
  if (opts?.unlocked && grownUp(target) && target.passwordHash) return false;
  return leavePin(profiles, leaving) !== null || leaveOwner(profiles, leaving) !== null;
}

/** For a list of profiles: true when the PIN is asked for now, and what was chosen opens after it. */
export function asksToLeave(
  profiles: readonly Person[],
  leaving: Child | null | undefined,
  id: string,
): boolean {
  const target = profiles.find((one) => one.id === id);
  // A grown-up's own PIN is asked for by the list itself.
  if (!leaveAsks(profiles, leaving, target, { unlocked: true })) return false;
  askParentToSwitch({ id, unlocked: true });
  return true;
}

/**
 * From a child's profile nobody sets a grown-up's PIN: the child would be the one who knows it. Only
 * where no grown-up has any other way in it stays possible, so nobody is locked out.
 */
export const leavesPinToGrownUp = (
  profiles: readonly Person[],
  active: Person | null | undefined,
  target: Person | null | undefined,
): boolean =>
  !!active &&
  !grownUp(active) &&
  grownUp(target) &&
  profiles.some((one) => grownUp(one) && !pinIsNeeded(one));

/**
 * Who may change what keeps a child in: a kid's PIN, whether a profile is a kid's, and the first PIN
 * of a grown-up. A profile that opens without a PIN proves nothing once another grown-up has one, as
 * the child can open it too. While no grown-up has a PIN nothing is asked, so nobody is locked out.
 * `checkFor`: how to check their PINs where Pier does not keep them itself. `kept` as above.
 */
export function grownUpCheck(
  profiles: readonly Person[],
  active: Person | null | undefined,
  unlocked: ReadonlySet<string>,
  checkFor?: CheckFor,
  kept: readonly KeptPin[] = [],
): GrownUpCheck {
  const here = grownUp(active);
  const pin = anyGrownUpPin(profiles, checkFor, kept);
  const proven = here && !!active?.passwordHash && unlocked.has(active.id);
  return {
    here,
    noPins: !pin,
    ask: proven ? null : pin,
  };
}
