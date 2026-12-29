import { useSyncExternalStore } from "react";

export type MusicWidth = "narrow" | "column" | "full";
const COLUMN = "(min-width: 1100px)";
const FULL = "(min-width: 1500px)";

const read = (): MusicWidth =>
  window.matchMedia(FULL).matches
    ? "full"
    : window.matchMedia(COLUMN).matches
      ? "column"
      : "narrow";

function subscribe(listener: () => void) {
  const queries = [COLUMN, FULL].map((query) => window.matchMedia(query));
  queries.forEach((query) => query.addEventListener("change", listener));
  return () => queries.forEach((query) => query.removeEventListener("change", listener));
}

/** How many of the Music page's columns fit the window. */
export const useWideMusic = () => useSyncExternalStore(subscribe, read, read);
