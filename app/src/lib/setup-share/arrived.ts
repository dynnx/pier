import { isSetupLink } from "./read";

// A link can arrive before there is anything on the screen that could show it.
let waiting: string | null = null;
const listeners = new Set<(text: string) => void>();

/** Shows the setup in a link, or in what somebody pasted. */
export function openSetup(text: string): void {
  if (listeners.size === 0) waiting = text;
  else listeners.forEach((listener) => listener(text));
}

export function onSetupOpened(listener: (text: string) => void): () => void {
  listeners.add(listener);
  const text = waiting;
  waiting = null;
  if (text !== null) listener(text);
  return () => listeners.delete(listener);
}

const LAUNCHED = "harbor.setup.launched";

/** The link Pier was started with is handed over again on every reload. True only the first time. */
export function firstTimeThisRun(url: string): boolean {
  try {
    if (sessionStorage.getItem(LAUNCHED) === url) return false;
    sessionStorage.setItem(LAUNCHED, url);
  } catch {}
  return true;
}

/** Takes a link that belongs here. False for any other. */
export function routeSetup(url: string): boolean {
  if (!isSetupLink(url)) return false;
  openSetup(url);
  return true;
}
