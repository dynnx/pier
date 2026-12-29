import { useCallback, useEffect, useRef } from "react";

const QUIET_MS = 2_000;

/**
 * Sends what was changed on a page: a moment after the last change, and when the page closes.
 * `owner` tells whose page it is; after a change of profile or account nothing is sent any more.
 */
export function useSendLater(page: {
  send: () => Promise<unknown>;
  owner: () => string | null;
  failed: (error: unknown) => void;
}): { sendNow: () => void; sendLater: () => void } {
  const latest = useRef(page);
  latest.current = page;
  const unsent = useRef<{ owner: string; timer: ReturnType<typeof setTimeout> } | null>(null);

  const sendNow = useCallback(() => {
    if (unsent.current) clearTimeout(unsent.current.timer);
    unsent.current = null;
    if (latest.current.owner() === null) return;
    void latest.current.send().catch(latest.current.failed);
  }, []);

  const sendLater = useCallback(() => {
    const mine = latest.current.owner();
    if (unsent.current) clearTimeout(unsent.current.timer);
    unsent.current = null;
    if (mine === null) return;
    const waiting = {
      owner: mine,
      timer: setTimeout(() => {
        if (latest.current.owner() !== mine) return;
        // Without a connection it goes out when the page closes; no message while someone types.
        void latest.current.send().then(
          () => {
            if (unsent.current === waiting) unsent.current = null;
          },
          () => {},
        );
      }, QUIET_MS),
    };
    unsent.current = waiting;
  }, []);

  useEffect(
    () => () => {
      if (unsent.current && unsent.current.owner === latest.current.owner()) sendNow();
    },
    [sendNow],
  );

  return { sendNow, sendLater };
}
