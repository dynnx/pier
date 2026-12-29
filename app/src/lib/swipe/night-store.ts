import { useSyncExternalStore } from "react";
import { Night, NO_NIGHT, type NightView } from "./night";

/** The movie night of the room this Pier is in. `useNightRoom` puts it here; screens only read it. */
let night: Night | null = null;
let stop = () => {};
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

export function setNight(next: Night | null): void {
  stop();
  night = next;
  stop = next ? next.subscribe(tell) : () => {};
  tell();
}

export const currentNight = (): Night | null => night;

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useNight(): { night: Night | null; view: NightView } {
  const view = useSyncExternalStore(
    listen,
    () => night?.view() ?? NO_NIGHT,
    () => NO_NIGHT,
  );
  return { night, view };
}
