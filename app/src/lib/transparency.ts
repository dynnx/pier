import { useMemo, useSyncExternalStore } from "react";
import { isMacDesktop } from "@/lib/platform";
import { useSettings, type Settings } from "@/lib/settings";
import { isLightColor, resolveTokens } from "@/lib/theme";

export const REDUCED_TRANSPARENCY = "(prefers-reduced-transparency: reduce)";

/** What a Mac says: its WebKit doesn't know the media query, so the app asks the system itself. */
let macReduced = false;
const listeners = new Set<() => void>();

async function askMac(): Promise<void> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const next = (await invoke<boolean>("reduced_transparency")) === true;
    if (next === macReduced) return;
    macReduced = next;
    listeners.forEach((listener) => listener());
  } catch {
    // An app without the question leaves the choice to the switch.
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const media = window.matchMedia(REDUCED_TRANSPARENCY);
  media.addEventListener("change", listener);
  const mac = isMacDesktop();
  // It is changed in the system's own settings, so coming back to Pier is when to look again.
  if (mac) {
    void askMac();
    window.addEventListener("focus", askMac);
  }
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", listener);
    if (mac) window.removeEventListener("focus", askMac);
  };
}

const reducedNow = () => macReduced || window.matchMedia(REDUCED_TRANSPARENCY).matches;

/** Only the dark Studio look without a background picture takes part. */
export function transparencyPossible(theme: Settings["theme"]): boolean {
  return (
    theme.preset === "studio" &&
    !theme.backgroundImage &&
    !isLightColor(resolveTokens(theme)["--color-canvas"])
  );
}

/**
 * Transparency: the background takes the colors of the artwork in front.
 * `possible`: it can show in this look. `reduced`: the computer asks for less of it, so it stays
 * off while the choice is kept. `on`: it shows.
 */
export function useTransparency(): { possible: boolean; reduced: boolean; on: boolean } {
  const { settings } = useSettings();
  const possible = useMemo(() => transparencyPossible(settings.theme), [settings.theme]);
  const reduced = useSyncExternalStore(subscribe, reducedNow, () => false);
  return { possible, reduced, on: possible && !reduced && settings.livingColor };
}
