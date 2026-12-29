import { pinIsElsewhere } from "@/lib/pin-needed";
import { applyRoster, readLocalRoster } from "@/lib/profile-sync/roster-store";
import { emptyRoster, readRoster, type RosterBook } from "./roster";

const KEY = "harbor.github.roster.v1";

let version = 0;
const listeners = new Set<() => void>();
/** Another number whenever the list may say something new. */
export const rosterVersion = (): number => version;
export function subscribeRosterBook(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
function changed(): void {
  version++;
  for (const listener of listeners) listener();
}

export function loadRosterBook(): RosterBook {
  try {
    return readRoster(localStorage.getItem(KEY));
  } catch {
    return emptyRoster();
  }
}

export function saveRosterBook(book: RosterBook): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(book));
  } catch {
    // The next round finds out the same again.
  }
  changed();
}

/**
 * Before new or locked profiles are written: closed right after that, a child who just came would be
 * open until the next round, and nobody would know who was in use here before. The rest of the list
 * comes after the profiles. Who isn't there in the end is left out again by the next round.
 */
export function noteLocks(locked: RosterBook["locked"]): void {
  const book = loadRosterBook();
  if (Object.keys(locked).every((id) => id in book.locked)) return;
  saveRosterBook({ ...book, locked: { ...locked, ...book.locked } });
}

/**
 * Signed out, or signed in as someone else: the profiles here are nobody's yet. The device stays
 * who it is, so that what it said about its PINs can still be taken back, and a PIN set here is no
 * older for it. What was in use here before opens again. A profile that came with the account while
 * its PIN is elsewhere stays locked, or signing out would be a way around the PIN.
 */
export function forgetRosterBook(): void {
  try {
    const { me, pinSet, locked: all, ids } = loadRosterBook();
    const locked = Object.fromEntries(Object.entries(all).filter(([, wasHere]) => !wasHere));
    const people = readLocalRoster();
    const opens = (one: { id: string; passwordHash?: string | null }) =>
      all[one.id] && pinIsElsewhere(one);
    if (me || Object.keys({ ...pinSet, ...locked }).length > 0)
      localStorage.setItem(KEY, JSON.stringify({ ...emptyRoster(), me, pinSet, locked }));
    else localStorage.removeItem(KEY);
    if (people.some(opens))
      applyRoster({
        replaceWith: people.map((one) => (opens(one) ? { ...one, passwordHash: null } : one)),
        dropLocalIds: [],
        syncIdByLocalId: ids,
      });
  } catch {
    void 0;
  }
  changed();
}

/** Someone took a profile off this device, so it goes on the others as well. */
export function noteCloudProfileDeleted(localId: string): void {
  const book = loadRosterBook();
  if (!book.ids[localId] || book.gone.includes(localId)) return;
  saveRosterBook({ ...book, gone: [...book.gone, localId] });
}
