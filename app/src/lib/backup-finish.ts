// A restore writes many things one after the other. The whole backup is kept aside until the last
// one is written, so that a restore the app was closed in the middle of is done again at the next
// start, before anything reads what is half there. Doing it twice gives the same as once.

import { reloadAppWindow } from "@/lib/app-reload";
import type { Backup } from "@/lib/backup";
import {
  holdRoster,
  isRosterHeld,
  keepRestored,
  openRestored,
  releaseRoster,
} from "@/lib/restored-roster";
import { keepRestoreNote, type RestorePart } from "@/lib/restore-missing";
import { PROFILES_KEY } from "@/lib/settings/profile-store";
import { dropPendingCritical } from "@/lib/storage-recovery";

/** How often this restore was started. Not named "harbor.", so no backup holds it. */
const OPEN = "pier.restore.open.v1";
/** In its place once the restore is over and only the kept backup is still to be deleted. */
const OVER = "0";
const TRIES = 3;
/** Longer than any restore takes. After it the app starts again and has another try. */
const PATIENCE_MS = 60_000;

const DB = "pier-restore";
const STORE = "backup";

async function withStore<T>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const work = db.transaction(STORE, mode);
      const request = use(work.objectStore(STORE));
      work.oncomplete = () => resolve(request.result);
      work.onerror = work.onabort = () => reject(work.error);
    });
  } finally {
    db.close();
  }
}

const keepAside = (backup: Backup) => withStore("readwrite", (store) => store.put(backup, STORE));
const keptAside = () => withStore<Backup | undefined>("readonly", (store) => store.get(STORE));

const deleteAside = () => withStore("readwrite", (store) => store.clear());

/**
 * The backup holds sign-ins, so it must not stay behind. When it can't be deleted now, `OPEN` stays
 * too, and every start tries again without restoring anything.
 */
async function forget(): Promise<void> {
  try {
    await deleteAside();
  } catch (error) {
    console.warn("[backup] the kept backup could not be deleted yet", error);
    try {
      localStorage.setItem(OPEN, OVER);
    } catch {
      // No room for it. A start deletes what is kept without it too.
    }
    return;
  }
  localStorage.removeItem(OPEN);
}

/** One at a time, also over windows: a second one waits until the restore of the first is over. */
let before: Promise<unknown> = Promise.resolve();
function alone<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request(OPEN, work);
  const mine = before.then(work, work);
  before = mine;
  return mine;
}

const apply = async (backup: Backup) => (await import("@/lib/backup")).applyBackup(backup);

let latest: Promise<unknown> = Promise.resolve();
/** When the restore that runs now, if any, is done or failed. */
export const restoreOver = (): Promise<unknown> => latest.catch(() => {});

/** Gives back what could not be put back, for the page to say before the app starts again. */
export function restoreBackup(backup: Backup): Promise<RestorePart[]> {
  const mine = alone(async () => {
    try {
      // First, so that an older one can never be taken for this one.
      await deleteAside();
      localStorage.setItem(OPEN, "1");
      await keepAside(backup);
    } catch (error) {
      // No room to keep it aside: then it is only safe when nothing comes in between, as before.
      console.warn("[backup] this restore can't be finished later", error);
    }
    // A second file while the page of the first one still stands.
    const again = isRosterHeld();
    try {
      holdRoster();
      openRestored();
      const missing = await apply(backup);
      dropPendingCritical(PROFILES_KEY);
      keepRestoreNote([]);
      keepRestored();
      return missing;
    } catch (error) {
      if (again) keepRestored();
      else releaseRoster();
      throw error;
    } finally {
      await forget();
    }
  });
  latest = mine;
  return mine;
}

export function isRestoreOpen(): boolean {
  try {
    return Number(localStorage.getItem(OPEN)) > 0;
  } catch {
    return false;
  }
}

/**
 * At the start of the app, after the stored data is there and before anything reads it. True when
 * the app starts again and nothing more should be done.
 */
export async function finishRestore(): Promise<boolean> {
  if (!isRestoreOpen()) {
    // Whatever is still kept belongs to no restore. The start doesn't wait for this.
    void alone(async () => {
      if (!isRestoreOpen()) await forget();
    }).catch(() => {});
    return false;
  }
  const finish = alone(async () => {
    // Another window may have finished it.
    if (!isRestoreOpen()) return;
    const tries = Number(localStorage.getItem(OPEN)) || 1;
    if (tries > TRIES) return forget();
    localStorage.setItem(OPEN, String(tries + 1));
    let backup: Backup | undefined;
    try {
      backup = await keptAside();
    } catch {
      return; // It may be readable at the next start.
    }
    if (backup)
      await apply(backup).then(keepRestoreNote, (error) =>
        console.warn("[backup] the restore could not be finished", error),
      );
    await forget();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    finish,
    new Promise<void>((resolve) => (timer = setTimeout(resolve, PATIENCE_MS))),
  ]);
  clearTimeout(timer);
  reloadAppWindow();
  return true;
}
