import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ThemeLayout } from "./theme";
import type { NavCustomization } from "@/chrome/nav-items";

export type ThemePreviewState = {
  layout: ThemeLayout;
  bokeh: boolean;
  navCustomization?: NavCustomization;
};

let current: ThemePreviewState | null = null;
const listeners = new Set<() => void>();

export function setThemePreview(next: ThemePreviewState | null): void {
  current = next;
  for (const fn of listeners) fn();
}

export function getThemePreview(): ThemePreviewState | null {
  return current;
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useThemePreview(): ThemePreviewState | null {
  return useSyncExternalStore(subscribe, getThemePreview, getThemePreview);
}

export function usePreviewNavCustomization(saved: NavCustomization): NavCustomization {
  return useThemePreview()?.navCustomization ?? saved;
}

/**
 * A value as it was before a preview began. Settings holds Theme Studio, so it may not swap its
 * own frame for the layout being tried: that would close the studio and lose the draft.
 */
export function useHeldInPreview<T>(value: T): T {
  const previewing = useThemePreview() !== null;
  const held = useRef(value);
  useEffect(() => {
    if (!previewing) held.current = value;
  }, [previewing, value]);
  return previewing ? held.current : value;
}
