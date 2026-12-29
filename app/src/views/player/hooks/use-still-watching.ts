import { useCallback, useEffect, useRef, useState } from "react";
import type { PlayEpisode } from "@/lib/view";

// Kept outside the player: a streamed next episode passes the source picker, which takes the
// player off the screen. Any press, here or on a phone remote, means someone is there.
let runs = 0;
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  const reset = () => {
    runs = 0;
  };
  for (const press of ["pointerdown", "keydown", "harbor:remote-open"])
    window.addEventListener(press, reset, true);
}

export function useStillWatching(params: {
  enabled: boolean;
  threshold: number;
  onContinue: (ep: PlayEpisode) => void;
  onStop: () => void;
}): {
  prompt: PlayEpisode | null;
  gateAdvance: (ep: PlayEpisode) => boolean;
  continueWatching: () => void;
  stopWatching: () => void;
} {
  const { enabled, threshold, onContinue, onStop } = params;
  const [prompt, setPrompt] = useState<PlayEpisode | null>(null);
  const onContinueRef = useRef(onContinue);
  const onStopRef = useRef(onStop);
  onContinueRef.current = onContinue;
  onStopRef.current = onStop;

  useEffect(() => {
    if (enabled) listen();
  }, [enabled]);

  const gateAdvance = useCallback(
    (ep: PlayEpisode): boolean => {
      if (!enabled || threshold <= 0) return false;
      if (runs + 1 >= threshold) {
        setPrompt(ep);
        return true;
      }
      runs += 1;
      return false;
    },
    [enabled, threshold],
  );

  const continueWatching = useCallback(() => {
    runs = 0;
    setPrompt((ep) => {
      if (ep) onContinueRef.current(ep);
      return null;
    });
  }, []);

  const stopWatching = useCallback(() => {
    runs = 0;
    setPrompt(null);
    onStopRef.current();
  }, []);

  return { prompt, gateAdvance, continueWatching, stopWatching };
}
