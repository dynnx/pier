import { useSyncExternalStore } from "react";
import {
  goesOn,
  HIDDEN_RECENTS_KEY as KEY,
  listOwner,
  listOwners,
  listView,
  onListOwner,
  ownListKey,
  takeFromShared,
} from "@/lib/own-lists";
import { readMusicPreference, writeMusicPreference } from "./preferences";

function read(owner: string): string[] {
  const own = readMusicPreference(ownListKey(KEY, owner));
  return parse(own ?? (goesOn(owner) ? readMusicPreference(KEY) : null));
}

function parse(text: string | null): string[] {
  try {
    const value = JSON.parse(text ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

let owner = listOwner();
let view = listView();
let hidden = read(owner);
const listeners = new Set<() => void>();

/** Somebody else can have taken over. */
function follow(): void {
  if (view === listView()) return;
  view = listView();
  owner = listOwner();
  hidden = read(owner);
  listeners.forEach((listener) => listener());
}
onListOwner(follow);

function commit(next: string[]): void {
  hidden = next.slice(-200);
  writeMusicPreference(ownListKey(KEY, owner), JSON.stringify(hidden));
  listeners.forEach((listener) => listener());
}

/** What an older version hid since, see takeFromShared. */
export function catchUpHiddenRecents(): void {
  const shared = parse(readMusicPreference(KEY));
  const own = listOwners()
    .filter((id) => id !== "default" && readMusicPreference(ownListKey(KEY, id)) !== null)
    .map((id) => ({ id, marks: read(id) }));
  const { fresh, owners, done } = takeFromShared(KEY, shared, own);
  for (const id of fresh.size > 0 ? owners : []) {
    const next = [...new Set([...read(id), ...fresh])].slice(-200);
    if (id === owner) commit(next);
    else writeMusicPreference(ownListKey(KEY, id), JSON.stringify(next));
  }
  done();
}

export function hideMusicRecent(id: string): void {
  follow();
  if (!id || hidden.includes(id)) return;
  commit([...hidden, id]);
}

export function unhideMusicRecent(id: string): void {
  follow();
  if (!id || !hidden.includes(id)) return;
  commit(hidden.filter((entry) => entry !== id));
}

export function useHiddenMusicRecents(): string[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => hidden,
    () => hidden,
  );
}

export function isMusicRecentHidden(id: string): boolean {
  return hidden.includes(id);
}
