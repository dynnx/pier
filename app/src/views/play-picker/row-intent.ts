import { useEffect, useRef } from "react";
import { INTENT_PREWARM_DELAY_MS } from "@/lib/streams/p2p-prewarm";

/** Tells a row's `onIntent` once it is rested on long enough to mean it, and when that is over. */
export function useRowIntent(onIntent?: () => void, onIntentCancel?: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const clear = () => {
    if (timer.current != null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  return {
    soon: () => {
      if (!onIntent || timer.current != null) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        fired.current = true;
        onIntent();
      }, INTENT_PREWARM_DELAY_MS);
    },
    cancel: () => {
      const was = fired.current;
      fired.current = false;
      clear();
      if (was) onIntentCancel?.();
    },
  };
}
