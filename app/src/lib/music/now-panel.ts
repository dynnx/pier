import { useSyncExternalStore } from "react";
import { readMusicPreference, writeMusicPreference } from "./preferences";

const KEY = "harbor.music.now-panel.v1";
type NowPanel = { open: boolean; offered: boolean };
let state: NowPanel | undefined;
const listeners = new Set<() => void>();

const read = () => (state ??= { open: readMusicPreference(KEY) !== "off", offered: false });
const publish = (next: NowPanel) => {
  state = next;
  listeners.forEach((listener) => listener());
};

/** The page tells the player bar whether there is a panel to open right now. */
export function offerMusicNowPanel(offered: boolean): void {
  if (read().offered !== offered) publish({ ...read(), offered });
}

export function setMusicNowPanel(open: boolean): void {
  writeMusicPreference(KEY, open ? "on" : "off");
  publish({ ...read(), open });
}

export function useMusicNowPanel(): NowPanel {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    read,
  );
}
