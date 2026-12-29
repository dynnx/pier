import { useCallback, useEffect, useRef, useState } from "react";

const secondsOf = (wait: (() => number) | undefined) => Math.ceil((wait?.() ?? 0) / 1000);

/** The seconds left before a PIN may be tried again, counting down, and a way to look again. */
export function usePinWait(wait: (() => number) | undefined): [number, () => void] {
  const latest = useRef(wait);
  latest.current = wait;
  const [left, setLeft] = useState(() => secondsOf(latest.current));
  const look = useCallback(() => setLeft(secondsOf(latest.current)), []);
  const waiting = left > 0;
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(look, 500);
    return () => window.clearInterval(id);
  }, [waiting, look]);
  return [left, look];
}

/** 75 as "1:15", which reads the same in every language. */
export function pinWaitText(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
