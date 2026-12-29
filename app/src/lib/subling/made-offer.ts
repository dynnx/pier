import { useSyncExternalStore } from "react";

/** Subling over the video, when it is there, writes subtitles from the sound on request. */
export type MadeOffer = { can(): boolean; start(): void };

let current: MadeOffer | null = null;
const listeners = new Set<() => void>();

export function offerMade(offer: MadeOffer): () => void {
  current = offer;
  for (const listener of listeners) listener();
  return () => {
    if (current !== offer) return;
    current = null;
    for (const listener of listeners) listener();
  };
}

export function useMadeOffer(): MadeOffer | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => null,
  );
}
