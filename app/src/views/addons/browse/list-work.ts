import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useT } from "@/lib/i18n";
import { errorText } from "@/views/settings/plugins-panel/copy";

/** What is being done to a list, and what went wrong, by "<kind>|<address>". */
type Work = { busy: string | null; errors: Record<string, string> };
const IDLE: Work = { busy: null, errors: {} };
const works = new Map<string, Work>();
const watchers = new Map<string, Set<() => void>>();

function put(list: string, work: Work): void {
  if (work.busy || watchers.has(list)) works.set(list, work);
  else works.delete(list);
  for (const tell of watchers.get(list) ?? []) tell();
}

export const isListBusy = (list: string): boolean => !!works.get(list)?.busy;

/** Does something with a list that nothing else is being done to, and shows it on its card. */
export async function workOnList(
  list: string,
  key: string,
  work: () => Promise<unknown>,
): Promise<void> {
  const { [key]: _, ...errors } = works.get(list)?.errors ?? {};
  put(list, { busy: key, errors });
  try {
    await work();
  } finally {
    put(list, { busy: null, errors });
  }
}

/**
 * One runner for a list, shared by its card and its own page: closing the page in the middle of
 * "Add all" doesn't lose sight of it, and the card says it when something went wrong.
 */
export function useListRunner(list: string) {
  const t = useT();
  const words = useRef(t);
  useEffect(() => {
    words.current = t;
  }, [t]);
  const subscribe = useCallback(
    (tell: () => void) => {
      const all = watchers.get(list) ?? new Set();
      watchers.set(list, all.add(tell));
      return () => {
        all.delete(tell);
        if (all.size) return;
        watchers.delete(list);
        // Nobody looks at it any more; what is still running stays known.
        if (!works.get(list)?.busy) works.delete(list);
      };
    },
    [list],
  );
  const now = () => works.get(list) ?? IDLE;
  const { busy, errors } = useSyncExternalStore(subscribe, now, now);
  const run = useCallback(
    async (key: string, work: () => Promise<unknown>) => {
      if (isListBusy(list)) return;
      try {
        await workOnList(list, key, work);
      } catch (problem) {
        const errors = { ...works.get(list)?.errors, [key]: errorText(words.current, problem) };
        put(list, { busy: null, errors });
      }
    },
    [list],
  );
  return { busy, errors, run };
}
