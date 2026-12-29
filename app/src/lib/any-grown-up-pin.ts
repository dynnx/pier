import { keptPins } from "./kept-pin";
import { kidLockOf } from "./kid-lock";
import { keptNuvioPins } from "./nuvio/kept-pin";
import { nuvioPinCheck } from "./nuvio/nuvio-profiles";
import { verifyNuvioPinHash } from "./nuvio/pin-hash";
import { hasPin } from "./pin-needed";
import { anyPinCheck, type PinCheck } from "./pin-tries";

type Person = {
  id: string;
  isPrimary?: boolean;
  passwordHash?: string | null;
  kid?: { parentPinHash: string | null } | null;
};

/**
 * The PIN of any grown-up on this device or the parent PIN of any child, or null when there is none.
 * For what is always asked first, whoever's profile is open and whichever child it is about.
 * A PIN that is still to be set here opens nothing, so it isn't one; the kept ones count as elsewhere.
 */
export function anyGrownUpPin(profiles: readonly Person[]): PinCheck | null {
  const able = profiles.filter((one) => (one.isPrimary || !one.kid) && hasPin(one));
  // Nuvio keeps the PINs of its profiles itself.
  const nuvio = able
    .filter((one) => one.id.startsWith("nuvio-"))
    .map((one) => nuvioPinCheck(Number(one.id.slice("nuvio-".length))));
  // Pier's own people and Nuvio's each have their own kept ones, which say nothing among the others.
  const isNuvio = profiles.some((one) => one.id.startsWith("nuvio-"));
  const kept = able.length > 0 ? [] : isNuvio ? keptNuvioPins() : keptPins();
  const hashes = [
    ...able.filter((one) => !one.id.startsWith("nuvio-")).map((one) => one.passwordHash!),
    ...kept.map((one) => one.passwordHash),
    ...profiles.flatMap((one) => kidLockOf(one) ?? []),
  ];
  const own =
    hashes.length > 0
      ? anyPinCheck([...new Set(hashes)], isNuvio ? verifyNuvioPinHash : undefined)
      : null;
  if (nuvio.length === 0) return own;

  const check = async (pin: string) => {
    // The right PIN of one is no wrong one for the others.
    const undo: (() => void)[] = [];
    let right = false;
    for (const one of nuvio) {
      if (one.wait() > 0) continue;
      const before = one.keepTries();
      right = (await one(pin)).ok;
      if (right) break;
      undo.push(before);
    }
    right ||= (await own?.(pin)) ?? false;
    if (right) for (const one of undo) one();
    return right;
  };
  const waits = [...nuvio, ...(own ? [own] : [])];
  return Object.assign(check, { wait: () => Math.min(...waits.map((one) => one.wait?.() ?? 0)) });
}
