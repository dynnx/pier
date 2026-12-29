import { useSyncExternalStore } from "react";

// Which own channel's page Live TV shows. Kept here because the Live page is taken down while
// something plays, and Back has to land on the same page.

let page: string | null = null;
const listeners = new Set<() => void>();

export function openOwnPage(id: string | null): void {
  page = id;
  for (const listener of listeners) listener();
}

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useOwnPage = (): string | null => useSyncExternalStore(listen, () => page);
