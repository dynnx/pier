import {
  BaseDirectory,
  exists,
  mkdir,
  readTextFile,
  remove,
  writeTextFile,
} from "@tauri-apps/plugin-fs";

const DIR = "music-store";
const FLUSH_MS = 500;
const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const cache = new Map<string, unknown>();
const pending = new Map<string, ReturnType<typeof setTimeout>>();
/** Files that are there but could not be opened. They are not written over until the next start. */
const unopened = new Set<string>();
/** Files that could be opened, but not all of what was in them could be understood. */
const damaged = new Set<string>();
let ready: Promise<void> | null = null;

function fileFor(name: string): string {
  const safe = name.replace(/[^a-z0-9._-]/gi, "_").slice(0, 80);
  return `${DIR}/${safe}.json`;
}

async function ensureDir(): Promise<void> {
  ready ??= (async () => {
    if (await exists(DIR, { baseDir: BaseDirectory.AppData })) return;
    await mkdir(DIR, { baseDir: BaseDirectory.AppData, recursive: true });
  })().catch(() => {});
  return ready;
}

export async function readLocalJson<T>(name: string): Promise<T | null> {
  if (cache.has(name)) return cache.get(name) as T;
  if (!IS_TAURI) return null;
  let raw: string;
  try {
    const path = fileFor(name);
    if (!(await exists(path, { baseDir: BaseDirectory.AppData }))) return null;
    raw = await readTextFile(path, { baseDir: BaseDirectory.AppData });
  } catch {
    unopened.add(name);
    return null;
  }
  try {
    const value = JSON.parse(raw) as T;
    // Who asked before went on without it, so what is written by now may be without it too.
    if (unopened.has(name)) return cache.has(name) ? (cache.get(name) as T) : value;
    // A selection made while the read was pending is newer than the file.
    if (cache.has(name)) return cache.get(name) as T;
    cache.set(name, value);
    return value;
  } catch {
    damaged.add(name);
    await keepDamaged(name, raw);
    return null;
  }
}

/** How many damaged versions of one list are kept. After that the newest takes the last place. */
const MAX_DAMAGED = 5;

/** The next save writes over a damaged file, so what is still in it is put beside it first. */
async function keepDamaged(name: string, raw: string): Promise<void> {
  if (!raw.trim()) return;
  try {
    const options = { baseDir: BaseDirectory.AppData };
    const file = fileFor(name).slice(DIR.length + 1);
    let path = "";
    for (let i = 1; i <= MAX_DAMAGED; i++) {
      path = `${DIR}/damaged-${i > 1 ? `${i}-` : ""}${file}`;
      if (!(await exists(path, options))) break;
      if ((await readTextFile(path, options).catch(() => null)) === raw) return;
    }
    await writeTextFile(path, raw, options);
  } catch {
    unopened.add(name);
  }
}

/** Its file is not to be written over: it can't be opened, or not be put aside. */
export function localJsonClosed(name: string): boolean {
  return unopened.has(name);
}

/** Its file is there, but what it held is not known, or not all of it. */
export function localJsonUnread(name: string): boolean {
  return unopened.has(name) || damaged.has(name);
}

/**
 * What a closed file holds by now. Nobody else is told: the lists on screen were read without it,
 * so the file stays closed for them.
 */
export async function peekClosedJson(name: string): Promise<unknown> {
  if (!unopened.has(name) || cache.has(name)) return null;
  try {
    return JSON.parse(await readTextFile(fileFor(name), { baseDir: BaseDirectory.AppData }));
  } catch {
    return null;
  }
}

/** Writes a file that stays closed. Only for what was made out of `peekClosedJson`. */
export async function writeClosedJson(name: string, value: unknown): Promise<void> {
  await writeTextFile(fileFor(name), JSON.stringify(value), { baseDir: BaseDirectory.AppData });
}

export function cachedLocalJson<T>(name: string): T | null {
  return cache.has(name) ? (cache.get(name) as T) : null;
}

/** What the app knows under these names is not in their files. */
const unsaved = new Set<string>();
export const localJsonUnsaved = (name: string): boolean => unsaved.has(name);

async function flush(name: string): Promise<void> {
  if (!IS_TAURI || unopened.has(name)) return;
  const value = cache.get(name);
  if (value === undefined) return;
  try {
    await ensureDir();
    await writeTextFile(fileFor(name), JSON.stringify(value), {
      baseDir: BaseDirectory.AppData,
    });
    damaged.delete(name);
    unsaved.delete(name);
    // Its profile was deleted while this was on its way.
    if (!cache.has(name)) await forgetLocalJson(name);
  } catch {
    if (cache.has(name)) unsaved.add(name);
  }
}

export function writeLocalJson(name: string, value: unknown): void {
  cache.set(name, value);
  const held = pending.get(name);
  if (held) clearTimeout(held);
  pending.set(
    name,
    setTimeout(() => {
      pending.delete(name);
      void flush(name);
    }, FLUSH_MS),
  );
}

export async function flushLocalJson(): Promise<void> {
  const names = [...pending.keys()];
  for (const name of names) {
    const held = pending.get(name);
    if (held) clearTimeout(held);
    pending.delete(name);
  }
  await Promise.all(names.map((name) => flush(name)));
}

export async function forgetLocalJson(name: string): Promise<void> {
  clearTimeout(pending.get(name));
  pending.delete(name);
  cache.delete(name);
  unsaved.delete(name);
  if (!IS_TAURI) return;
  const file = fileFor(name);
  // The copies keepDamaged made.
  const copies = ["", "2-", "3-", "4-", "5-"].map(
    (time) => `${DIR}/damaged-${time}${file.slice(DIR.length + 1)}`,
  );
  for (const path of [file, ...copies])
    await remove(path, { baseDir: BaseDirectory.AppData }).catch(() => {});
}

export async function hydrateJsonStore(name: string, legacyKey: string): Promise<void> {
  if (cache.has(name)) return;
  const stored = await readLocalJson<unknown>(name);
  if (cache.has(name)) return;
  if (stored !== null) return;
  let legacy: unknown = null;
  try {
    const raw = localStorage.getItem(legacyKey);
    legacy = raw ? JSON.parse(raw) : null;
  } catch {
    legacy = null;
  }
  if (legacy === null) return;
  cache.set(name, legacy);
  writeLocalJson(name, legacy);
}

export function readJsonStore<T>(name: string, legacyKey: string, fallback: T): T {
  const held = cachedLocalJson<T>(name);
  if (held !== null) return held;
  try {
    const raw = localStorage.getItem(legacyKey);
    const parsed = raw ? (JSON.parse(raw) as T) : null;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}
