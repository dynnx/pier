import { sha256Hex } from "@/lib/digest";

/**
 * The person's own pictures for titles, in the browser database: one good copy for this device and
 * a small one that goes along with the sync. A choice only holds the picture's id, `pic:<id>`.
 */
export type TitlePicture = { small: string; full: string };
type Row = TitlePicture & { id: string };
type Held = { small: string; url: string; size: number };

export const PICTURE_REF = /^pic:([0-9a-f]{16,64})$/;
const DATA = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** As text. More than this never travels, and is never taken from a file. */
export const SMALL_MAX = 64_000;
/** As text. What a backup may bring back. */
const FULL_MAX = 6_000_000;

const DB = "harbor-title-pictures";
const STORE = "pictures";

let held: Map<string, Held> | null = null;
let loading: Promise<boolean> | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

export function subscribeTitlePictures(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const pictureRef = (id: string): string => `pic:${id}`;
export const pictureOf = (value: string): string | null => PICTURE_REF.exec(value)?.[1] ?? null;
export const isSmallPicture = (value: unknown): value is string =>
  typeof value === "string" && value.length <= SMALL_MAX && DATA.test(value);

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(new Error("storage"));
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(new Error("storage"));
    });
  } finally {
    db.close();
  }
}

/** A short address for the page: the text of a picture is far too long to hand around. */
function addressOf(data: string): string {
  try {
    const [head, body] = data.split(",");
    const bytes = Uint8Array.from(atob(body), (letter) => letter.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: head.slice(5, head.indexOf(";")) }));
  } catch {
    return data;
  }
}

/** Reads them once. False when they can't be read now, which never means that there are none. */
export function loadTitlePictures(): Promise<boolean> {
  if (held) return Promise.resolve(true);
  if (typeof indexedDB === "undefined") return Promise.resolve(false);
  loading ??= run<Row[]>("readonly", (store) => store.getAll())
    .then((rows) => {
      const next = new Map<string, Held>();
      for (const row of rows)
        if (DATA.test(row?.full) && isSmallPicture(row.small))
          next.set(row.id, {
            small: row.small,
            url: addressOf(row.full),
            size: row.full.length,
          });
      held = next;
      changed();
      return true;
    })
    .catch(() => false)
    .finally(() => void (loading = null));
  return loading;
}

export const titlePicturesKnown = (): boolean => held !== null;
export const titlePictureUrl = (id: string): string | undefined => held?.get(id)?.url;
export const smallTitlePicture = (id: string): string | undefined => held?.get(id)?.small;

const idOf = async (small: string): Promise<string> => (await sha256Hex(small)).slice(0, 32);

/** Throws when it can't be kept: a choice without its picture would show nothing. */
export async function keepTitlePicture(picture: TitlePicture, id?: string): Promise<string> {
  if (!isSmallPicture(picture.small) || !DATA.test(picture.full) || picture.full.length > FULL_MAX)
    throw new Error("invalid");
  if (!(await loadTitlePictures())) throw new Error("storage");
  const name = id ?? (await idOf(picture.small));
  // A backup may hold the good copy of a picture that only came along small.
  const better = () => (held!.get(name)?.size ?? 0) < picture.full.length;
  if (!better()) return name;
  await run("readwrite", (store) => store.put({ id: name, ...picture } satisfies Row));
  if (better()) {
    held!.set(name, {
      small: picture.small,
      url: addressOf(picture.full),
      size: picture.full.length,
    });
    changed();
  }
  return name;
}

/** From another device: shown at once, kept as soon as the database is free. */
export function takeTitlePicture(id: string, small: string): void {
  if (!held || held.has(id) || !isSmallPicture(small)) return;
  held.set(id, { small, url: addressOf(small), size: small.length });
  void run("readwrite", (store) => store.put({ id, small, full: small } satisfies Row)).catch(
    () => {},
  );
  changed();
}

/** Takes away what nobody on this device chose any more. */
export async function dropTitlePictures(wanted: ReadonlySet<string>): Promise<void> {
  if (!held) return;
  for (const [id, { url }] of [...held]) {
    if (wanted.has(id)) continue;
    held.delete(id);
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    await run("readwrite", (store) => store.delete(id)).catch(() => {});
  }
}

/** For a backup. Null when they can't be read. */
export async function savedTitlePictures(): Promise<Record<string, TitlePicture> | null> {
  if (typeof indexedDB === "undefined") return null;
  const rows = await run<Row[]>("readonly", (store) => store.getAll()).catch(() => null);
  return rows && Object.fromEntries(rows.map(({ id, small, full }) => [id, { small, full }]));
}

/** Only what has the right shape. */
export function readTitlePictures(value: unknown): Record<string, TitlePicture> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([id, row]) =>
      PICTURE_REF.test(pictureRef(id)) &&
      isSmallPicture(row?.small) &&
      DATA.test(row.full) &&
      row.full.length <= FULL_MAX
        ? [[id, { small: row.small as string, full: row.full as string }]]
        : [],
    ),
  );
}

export const heldTitlePictures = (): Map<string, Held> => new Map(held);
export function forgetTitlePicturesForTests(next: Map<string, Held> | null = new Map()): void {
  held = next && new Map(next);
}
