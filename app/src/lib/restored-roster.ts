// After a restore the running app still has the old list of profiles and the old settings, until it
// starts again. The page that tells how it went can stand there for a long time, and Pier can be
// closed from it, so nothing in the app may write the old ones down over the restored ones.

let held = false;
const waiting = new Set<() => void>();

/** From before the restore writes its list until the app starts again. */
export const holdRoster = (): void => void (held = true);
/** The list was read from storage anew, or the restore failed. */
export function releaseRoster(): void {
  shut?.();
  if (!held) return;
  held = false;
  for (const saveNow of waiting) saveNow();
}
/** Told when saving goes on in the running app: what wasn't written meanwhile still has to be. */
export function onRosterReleased(saveNow: () => void): () => void {
  waiting.add(saveNow);
  return () => void waiting.delete(saveNow);
}
export const isRosterHeld = (): boolean => held;

// Hundreds of places in the app write down what they hold in memory: lists, marks, groups of a
// playlist, how far something was watched. None of them knows of the restore, so once it is done they
// are all stopped in one place, in this page only.
let shut: (() => void) | null = null;
/** All, or the one key that may be written now. */
let letThrough: boolean | string = false;
const isStopped = (key: string): boolean =>
  letThrough !== true && letThrough !== key && key.startsWith("harbor.");

/** The restore is done: until Pier starts again nothing it put back is written over. */
export function keepRestored(): void {
  if (shut) return;
  // In a browser with Pier's server `localStorage` has methods of its own, see `asLocalStorage`.
  const store = Object.getPrototypeOf(localStorage) as Storage;
  const { setItem, removeItem } = store;
  store.setItem = function (key, value) {
    if (this !== localStorage || !isStopped(key)) setItem.call(this, key, value);
  };
  store.removeItem = function (key) {
    if (this !== localStorage || !isStopped(key)) removeItem.call(this, key);
  };
  shut = () => {
    Object.assign(store, { setItem, removeItem });
    shut = null;
  };
}
/** For another restore, whose own writes have to get through. */
export const openRestored = (): void => shut?.();
export const isRestoredKept = (key = "harbor."): boolean => shut !== null && isStopped(key);

/** For the page after a restore, whose new PINs belong to the restored people. */
export function writeRestored<T>(write: () => T, only?: string): T {
  const before = letThrough;
  letThrough = only ?? true;
  try {
    return write();
  } finally {
    letThrough = before;
  }
}

/**
 * A sign-in that renewed itself used up what is stored under `key`: without the new one the restored
 * person would be signed out. Only when that is what is stored (`isStored`), and not another sign-in
 * that the restore brought.
 */
export function saveRenewed(key: string, isStored: () => boolean, save: () => void): void {
  if (isRestoredKept(key) && isStored()) writeRestored(save, key);
  else save();
}
