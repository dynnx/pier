import { useSyncExternalStore } from "react";
import { subscribeWhoIsHere, whoIsHere } from "@/lib/child-open";

/**
 * One thing to take off, by the same function its own Remove button uses. Each is asked to go, also
 * when the page doesn't show it any more: a list that could not be read is not a removal.
 */
export type Removal = {
  key: string;
  remove: () => Promise<unknown>;
};

export type Removed = {
  removed: string[];
  failed: { key: string; problem: unknown }[];
  /** Not reached, because it was stopped. */
  left: string[];
};

/** An error whose message is already in the words of the person reading it. */
export class PlainError extends Error {}

export type Removing = { key: string; done: number; total: number; stopping: boolean };

/** The longest it works before the page may draw and be pressed again. */
const PAUSE_AFTER_MS = 30;

let now: Removing | null = null;
const stopping = () => !!now?.stopping;
const listeners = new Set<() => void>();
const put = (next: Removing | null) => {
  now = next;
  for (const tell of listeners) tell();
};

/**
 * Takes them off one after the other, so no two write the same list at once. One that fails stays
 * and the rest go on. There is only ever one run in the whole app; null when another one is going.
 * `after` is done once behind the last one that went.
 */
export async function removeInTurn(
  items: Removal[],
  after?: () => Promise<unknown>,
): Promise<Removed | null> {
  if (now) return null;
  const who = whoIsHere();
  // What somebody started doesn't go on in the profile of whoever comes after.
  const otherHere = () => whoIsHere() !== who;
  const unsubscribe = subscribeWhoIsHere(() => {
    if (otherHere()) stopRemoving();
  });
  const stopped = () => stopping() || otherHere();
  const result: Removed = { removed: [], failed: [], left: [] };
  let done = 0;
  let paused = performance.now();
  try {
    for (const [at, { key, remove }] of items.entries()) {
      put({ key, done, total: items.length, stopping: stopping() });
      if (performance.now() - paused > PAUSE_AFTER_MS) {
        await new Promise((go) => setTimeout(go));
        paused = performance.now();
      }
      if (stopped()) {
        result.left = items.slice(at).map((one) => one.key);
        break;
      }
      try {
        await remove();
        result.removed.push(key);
      } catch (problem) {
        result.failed.push({ key, problem });
      }
      done += 1;
    }
    if (after && result.removed.length) await after();
  } catch (problem) {
    console.warn("[addons] could not finish after removing", problem);
  } finally {
    unsubscribe();
    put(null);
  }
  return result;
}

/** The one that is going is finished, the rest stay. */
export function stopRemoving(): void {
  if (now) put({ ...now, stopping: true });
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** How far it is. Changes with each one that goes, so only for what shows it. */
export const useRemoving = (): Removing | null =>
  useSyncExternalStore(
    subscribe,
    () => now,
    () => now,
  );

/** Whether it is this one's turn. */
export const useIsGoing = (key: string): boolean =>
  useSyncExternalStore(
    subscribe,
    () => now?.key === key,
    () => now?.key === key,
  );

export const isRemoving = (): boolean => !!now;

export const useIsRemoving = (): boolean => useSyncExternalStore(subscribe, isRemoving, isRemoving);
