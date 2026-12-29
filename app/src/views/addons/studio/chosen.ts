import { useCallback, useEffect, useSyncExternalStore } from "react";
import { isRemoving } from "@/lib/addons-store/bulk-remove";
import { subscribeWhoIsHere, whoIsHere } from "@/lib/child-open";

export type Chosen = {
  on: boolean;
  ticks: ReadonlySet<string>;
  /** The question before anything goes is open. */
  asking: boolean;
  failed: ReadonlyMap<string, { name: string; reason: string }>;
};

const NOTHING: Chosen = { on: false, ticks: new Set(), asking: false, failed: new Map() };

/** By page. Only for who picked them: whoever comes next has picked nothing. */
const held = new Map<string, Chosen & { who: string }>();
const watchers = new Map<string, Set<() => void>>();
const tellAll = (page: string) => {
  for (const tell of watchers.get(page) ?? []) tell();
};

export function chosenOn(page: string): Chosen {
  const chosen = held.get(page);
  return chosen?.who === whoIsHere() ? chosen : NOTHING;
}

export function choose(page: string, change: Partial<Chosen>): void {
  held.set(page, { ...chosenOn(page), ...change, who: whoIsHere() });
  tellAll(page);
}

export function chooseNothing(page: string): void {
  if (held.delete(page)) tellAll(page);
}

export const isWatched = (page: string): boolean => !!watchers.get(page)?.size;

/**
 * What is picked on a page. Leaving the page drops it, but not while those are being deleted: then
 * the page finds it again, with what went wrong meanwhile.
 */
export function useChosen(page: string): Chosen {
  const subscribe = useCallback(
    (tell: () => void) => {
      const all = watchers.get(page) ?? new Set();
      watchers.set(page, all.add(tell));
      const stop = subscribeWhoIsHere(() => {
        const chosen = held.get(page);
        if (chosen && chosen.who !== whoIsHere()) held.delete(page);
        tell();
      });
      return () => {
        all.delete(tell);
        stop();
      };
    },
    [page],
  );
  useEffect(
    () => () => {
      // React also takes a page down and puts it right back.
      queueMicrotask(() => {
        if (!isWatched(page) && !isRemoving()) held.delete(page);
      });
    },
    [page],
  );
  return useSyncExternalStore(subscribe, () => chosenOn(page));
}
