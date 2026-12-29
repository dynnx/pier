import type { MangayomiSourceRecord } from "./types";

const DB_NAME = "harbor-manga-mangayomi";
const STORE = "sources";
const VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

let cache: MangayomiSourceRecord[] | null = null;
/** Counts what was saved and removed, so a list read meanwhile isn't taken for the newest. */
let changes = 0;
const listeners = new Set<() => void>();

export function subscribeMangayomiSources(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function notify(): void {
  for (const l of listeners) l();
}

export function mangayomiSourcesSync(): MangayomiSourceRecord[] {
  return cache ?? [];
}

/** False until the sources have been read once. */
export const mangayomiSourcesKnown = (): boolean => cache !== null;

export async function loadMangayomiSources(): Promise<MangayomiSourceRecord[]> {
  const began = changes;
  try {
    const db = await openDb();
    const list = await new Promise<MangayomiSourceRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () =>
        resolve(Array.isArray(req.result) ? (req.result as MangayomiSourceRecord[]) : []);
      req.onerror = () => reject(req.error);
    });
    if (changes !== began) return loadMangayomiSources();
    cache = list;
    notify();
    return list;
  } catch {
    return mangayomiSourcesSync();
  }
}

/** With `beside`, it is only saved while that one is still installed. */
export async function saveMangayomiSource(
  record: MangayomiSourceRecord,
  beside?: string,
): Promise<void> {
  const db = await openDb();
  // Looked up and written in one go, so an uninstall comes wholly before or after it.
  const saved = await new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const held = tx.objectStore(STORE);
    let wanted = beside === undefined;
    if (beside === undefined) held.put(record);
    else {
      const req = held.get(beside);
      req.onsuccess = () => {
        wanted = !!req.result;
        if (wanted) held.put(record);
      };
    }
    tx.oncomplete = () => resolve(wanted);
    tx.onerror = () => reject(tx.error);
  });
  if (!saved) return;
  changes += 1;
  cache = [...mangayomiSourcesSync().filter((x) => x.id !== record.id), record];
  notify();
}

/** Changes one that is installed, and never brings back one uninstalled meanwhile. Null from
 * `change` leaves it as it is. */
export async function changeMangayomiSource(
  id: string,
  change: (now: MangayomiSourceRecord) => MangayomiSourceRecord | null,
): Promise<void> {
  const db = await openDb();
  // Read and written in one go, so an uninstall comes wholly before or after it.
  const next = await new Promise<MangayomiSourceRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const held = tx.objectStore(STORE);
    let changed: MangayomiSourceRecord | null = null;
    const req = held.get(id);
    req.onsuccess = () => {
      const now = req.result as MangayomiSourceRecord | undefined;
      changed = now ? change(now) : null;
      if (changed) held.put(changed);
    };
    tx.oncomplete = () => resolve(changed);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  if (!next) return;
  changes += 1;
  cache = [...mangayomiSourcesSync().filter((x) => x.id !== id), next];
  notify();
}

export async function deleteMangayomiSource(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* ignore */
  }
  changes += 1;
  cache = mangayomiSourcesSync().filter((x) => x.id !== id);
  notify();
}
