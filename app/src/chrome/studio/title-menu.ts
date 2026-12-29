import { useSyncExternalStore } from "react";
import { useSettings } from "@/lib/settings";
import { useMediaQuery } from "@/lib/use-media-query";
import { studioRailCanOpen, useStudioTop } from "./rail-open";

/**
 * What a full screen title does with the menu while it is on screen: "beside" is the start where
 * there is room: only its icons, straight on the picture. "hidden" is the start in a narrow window.
 * "over" brings the whole menu back on top of the picture. Null when no title fills the window. The user's own
 * menu setting is never touched, so the menu is as it was once the title is left.
 */
export type TitleMenu = "beside" | "hidden" | "over" | null;

let state: TitleMenu = null;
const listeners = new Set<() => void>();

export function setTitleMenu(next: TitleMenu): void {
  if (next === state) return;
  state = next;
  for (const changed of listeners) changed();
}

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

export function useTitleMenu(): TitleMenu {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => null,
  );
}

/** From here on the icons fit beside the title's own text and row of episodes. */
const ROOM = "(min-width: 1100px)";

/** How the menu waits while a title fills the window. A menu at the top or a dock is put away. */
export function useTitleMenuRest(): "beside" | "hidden" {
  const { settings } = useSettings();
  const room = useMediaQuery(ROOM);
  const top = useStudioTop();
  return room && !top && studioRailCanOpen(settings.theme) ? "beside" : "hidden";
}
