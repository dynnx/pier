import { keptPins } from "@/lib/kept-pin";
import { pinIsElsewhere } from "@/lib/pin-needed";
import { holdsPin, isChild, LOCK, lockOf, nextItem, writesLocks } from "./locks";
import { loadRosterBook, saveRosterBook } from "./roster-shelf";

type Person = {
  id: string;
  name: string;
  isPrimary?: boolean;
  passwordHash?: string | null;
  kid?: object | null;
};
type Known = {
  id: string;
  isPrimary: boolean;
  passwordHash?: string | null;
  kid?: { parentPinHash?: string | null } | null;
};
const known = (one: Person): Known => one as unknown as Known;

/** A PIN here opens it, and so nothing is locked any more. */
export const isHeld = (one: Person, people: readonly Person[]): boolean =>
  holdsPin(known(one), people.map(known), keptPins().length > 0);

/** It came to this device while its PIN is on another one, and nobody was let in yet. */
export const isArrivedLocked = (one: Person): boolean =>
  isChild(known(one)) ? one.id in loadRosterBook().locked : pinIsElsewhere(one);

/**
 * Whose lock stands in for a grown-up's PIN while there is none on this device: the lock of this
 * child, else of another one, else of a grown-up. Null when nothing is locked, or a PIN is here.
 */
export function lockOwner<P extends Person>(
  profiles: readonly P[],
  child?: Person | null,
): P | null {
  // A Nuvio profile has its PIN with Nuvio.
  if (profiles.some((one) => one.id.startsWith("nuvio-"))) return null;
  if (profiles.some((one) => !isChild(known(one)) && isHeld(one, []))) return null;
  if (keptPins().length > 0) return null;
  const { locked } = loadRosterBook();
  const children = profiles.filter((one) => isChild(known(one)) && one.id in locked);
  return (
    children.find((one) => one.id === child?.id) ??
    children[0] ??
    profiles.find((one) => pinIsElsewhere(one)) ??
    null
  );
}

/** The same for a child that is to be left or changed; null where its own parent PIN is asked for. */
export function leaveOwner<P extends Person>(
  profiles: readonly P[],
  leaving: Person | null | undefined,
): P | null {
  if (!leaving || !isChild(known(leaving)) || known(leaving).kid?.parentPinHash) return null;
  return lockOwner(profiles, leaving);
}

/**
 * A PIN was set or taken off here, with that PIN. `people`: as they are now. A new one ends what was
 * locked. With the last grown-up's PIN goes what kept the children in, also on the other devices.
 */
export function notePinChange(id: string, people: readonly Person[]): void {
  const book = loadRosterBook();
  const before = JSON.stringify(book);
  for (const one of people) {
    if (one.id !== id && !isChild(known(one))) continue;
    if (isHeld(one, people)) {
      delete book.locked[one.id];
      continue;
    }
    const shared = book.ids[one.id];
    if (!writesLocks() || !shared || one.id in book.locked || pinIsElsewhere(one)) continue;
    if (lockOf(book.items, shared)?.pin !== true) continue;
    const key = LOCK + shared;
    book.items[key] = nextItem({ pin: false }, book.items[key], Date.now());
  }
  if (JSON.stringify(book) !== before) saveRosterBook(book);
}
