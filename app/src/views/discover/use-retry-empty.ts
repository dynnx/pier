import { useEffect, useRef } from "react";

const RETRY_MS = 30_000;

/** Asks again when the connection or the page comes back, and now and then while nothing loads. */
export function useRetryEmpty(active: boolean, nothing: boolean, retry: () => void) {
  const latest = useRef(retry);
  latest.current = retry;
  const opened = useRef(false);

  useEffect(() => {
    if (!active) return;
    // The first opening loads by itself.
    if (opened.current) latest.current();
    opened.current = true;
    const again = () => latest.current();
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [active]);

  useEffect(() => {
    if (!active || !nothing) return;
    const timer = window.setInterval(() => latest.current(), RETRY_MS);
    return () => window.clearInterval(timer);
  }, [active, nothing]);
}
