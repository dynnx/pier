import { goesOn, listOwner, listView, onListOwner, ownListKey } from "@/lib/own-lists";
import {
  cachedLocalJson,
  localJsonClosed,
  localJsonUnread,
  readJsonStore,
  readLocalJson,
  writeLocalJson,
} from "./local-store";

/** What somebody's Music list holds, or the shared one they go on from, as far as it was opened. */
export function peekMusicList(
  store: string,
  key: string,
  owner: string,
  kidsToo: boolean,
): unknown {
  const name = ownListKey(store, owner);
  const own = readJsonStore<unknown>(name, ownListKey(key, owner), null);
  if (own !== null || localJsonUnread(name) || !goesOn(owner, kidsToo)) return own;
  return readJsonStore<unknown>(store, key, null);
}

/** They have a list of their own, so it is not the shared one. */
function hasOwn(store: string, key: string, owner: string): boolean {
  if (cachedLocalJson(ownListKey(store, owner)) !== null) return true;
  try {
    return localStorage.getItem(ownListKey(key, owner)) !== null;
  } catch {
    // Without the browser's storage there is only the file.
    return false;
  }
}

/**
 * The same after a look at the files. `closed`: it is not to be written over. `own`: they have one,
 * so it is not the shared one. `begun`: only since this start, from all of the shared one.
 */
export async function openOwnMusicList(
  store: string,
  key: string,
  owner: string,
  kidsToo = false,
): Promise<{ held: unknown; closed: boolean; unread: boolean; own: boolean; begun: boolean }> {
  const name = ownListKey(store, owner);
  const own = await readLocalJson<unknown>(name);
  // Without the shared list, the first change would make a list of nothing but that change.
  const from = own === null && !localJsonUnread(name) && goesOn(owner, kidsToo) ? store : name;
  if (from === store) await readLocalJson<unknown>(store);
  return {
    held: peekMusicList(store, key, owner, kidsToo),
    closed: localJsonClosed(name) || localJsonClosed(from),
    unread: localJsonUnread(from),
    own: hasOwn(store, key, owner),
    begun: begun.has(name),
  };
}

type Opened<T> = {
  owner: string;
  value: T;
  /** Changes made before the file was opened, or null once it is. */
  early: Array<(value: T) => T> | null;
  closed: boolean;
  /** Its profile was deleted. */
  gone?: boolean;
  opening?: Promise<void>;
};

type Live = {
  /** False when it isn't open; then the file is what counts. */
  change: (owner: string, change: (held: unknown) => unknown) => boolean;
  forget: (owner: string) => void;
};
const lives = new Map<string, Live>();
const begun = new Set<string>();
/** Lists with changes that are only on screen, because their file is not to be written over. */
const onlyShown = new Set<string>();
export const hasOnlyShown = (store: string, owner: string): boolean =>
  onlyShown.has(ownListKey(store, owner));

/** Changes a list of somebody, that was opened before, from outside of its own module. */
export function changeOwnMusicList(
  store: string,
  owner: string,
  held: unknown,
  change: (held: unknown) => unknown,
): void {
  if (!lives.get(store)?.change(owner, change))
    writeLocalJson(ownListKey(store, owner), change(held));
}

/** Nothing of a deleted profile is saved any more, also not what is still waiting. */
export function closeOwnMusicLists(owner: string): void {
  for (const live of lives.values()) live.forget(owner);
}

/** A Music list of the open profile, kept in a file of the desktop app. */
export function ownMusicList<T>(
  store: string,
  key: string,
  parse: (held: unknown) => T,
  { kidsToo = false }: { kidsToo?: boolean } = {},
) {
  const listeners = new Set<() => void>();
  // Somebody can leave and be back before their file is open. Two of one list would lose changes.
  const opening = new Map<string, Opened<T>>();
  const start = (owner = listOwner()): Opened<T> => {
    const value = parse(peekMusicList(store, key, owner, kidsToo));
    const list = opening.get(owner);
    if (!list) return { owner, value, early: [], closed: false };
    list.value = (list.early ?? []).reduce((held, change) => change(held), value);
    return list;
  };
  let now = start();
  let view = listView(kidsToo);
  const publish = () => {
    for (const listener of listeners) listener();
  };
  const save = (list: Opened<T>) => {
    if (list.gone) return;
    const name = ownListKey(store, list.owner);
    if (list.closed) {
      onlyShown.add(name);
      return;
    }
    if (!hasOwn(store, key, list.owner) && goesOn(list.owner, kidsToo)) begun.add(name);
    writeLocalJson(name, list.value);
  };
  const follow = () => {
    if (listView(kidsToo) === view) return;
    view = listView(kidsToo);
    now = start();
    publish();
    void hydrate();
  };
  const hydrate = (): Promise<void> => {
    if (listView(kidsToo) !== view) {
      view = listView(kidsToo);
      now = start();
    }
    const list = now;
    if (!list.opening) opening.set(list.owner, list);
    return (list.opening ??= (async () => {
      const { held, closed } = await openOwnMusicList(store, key, list.owner, kidsToo);
      const early = list.early ?? [];
      list.early = null;
      opening.delete(list.owner);
      list.closed = closed;
      list.value = early.reduce((value, change) => change(value), parse(held));
      if (early.length > 0) save(list);
      if (list === now) publish();
    })());
  };
  onListOwner(follow);
  lives.set(store, {
    change(owner, change) {
      if (now.owner !== owner || now.early) return false;
      now.value = parse(change(now.value));
      save(now);
      publish();
      return true;
    },
    forget(owner) {
      const list = opening.get(owner);
      if (list) list.gone = true;
      if (now.owner === owner) now.gone = true;
    },
  });
  return {
    hydrate,
    get: (): T => now.value,
    ready: (): boolean => now.early === null,
    /** `change` runs again on what is in the file, when that is opened later. */
    change(change: (value: T) => T): void {
      follow();
      now.value = change(now.value);
      if (now.early) {
        now.early.push(change);
        void hydrate();
      } else save(now);
      publish();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
