import { useLayoutEffect, useSyncExternalStore } from "react";

/*
 * What stands over the whole of Pier until somebody has said who they are: the app lock and the
 * profile picker. Setup takes the focus by itself, so it has to know when it is behind one of them.
 */
let covers = 0;
const listeners = new Set<() => void>();
const change = (by: number) => {
  covers += by;
  listeners.forEach((tell) => tell());
};
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** Says that this covers the page for as long as it is open. */
export function useCoversPage(open: boolean): void {
  useLayoutEffect(() => {
    if (!open) return;
    change(1);
    return () => change(-1);
  }, [open]);
}

export const pageCovered = (): boolean => covers > 0;

/** Whether nothing on the page may be used or take the focus now. */
export const usePageCovered = (): boolean => useSyncExternalStore(subscribe, pageCovered);
