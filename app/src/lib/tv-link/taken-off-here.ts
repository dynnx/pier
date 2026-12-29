import { sharedLists } from "@/lib/custom-lists";
import { localCwStore } from "@/lib/local-cw";
import {
  noteBack,
  stillOnIn,
  takenElsewhereIn,
  takenOffIn,
  type TakenElsewhere,
} from "@/lib/taken-off";
import { accountOfTwo, borrows } from "@/lib/tv-link/borrowed";
import { ownWatchlistStore, watchlistStore } from "@/lib/watchlist";

/** The lines whose removals are only told when a person made them. */
export type TakenOffLine = "watch|" | "watchlist|" | "list|";
export type TakenOff = {
  /** When this was taken off by hand here, if it was. */
  at: (line: TakenOffLine, id: string) => number | undefined;
  /** What the person took off in their account with another app, if that says so. */
  elsewhere?: (line: TakenOffLine, id: string) => TakenElsewhere | undefined;
  /** When it was taken off at a service only, and stayed on here. */
  stillOn?: (line: TakenOffLine, id: string) => number | undefined;
  store: (line: TakenOffLine) => { name: string; lost: boolean };
  /** What the store holds now. */
  back: (line: TakenOffLine, ids: ReadonlySet<string>) => void;
};

function readable(name: string, line: TakenOffLine): boolean {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(name) ?? "null");
    // Places are kept by title, so a list there is damage.
    return !!held && typeof held === "object" && !(line === "watch|" && Array.isArray(held));
  } catch {
    return false;
  }
}

/** What the person who has this profile open took off. */
export function takenOffHere(profile: () => string): TakenOff {
  const store = (line: TakenOffLine): string =>
    line === "watch|"
      ? localCwStore(borrows("account") || undefined, profile())
      : line === "watchlist|"
        ? borrows("account")
          ? ownWatchlistStore(profile())
          : watchlistStore()
        : sharedLists.store();
  // Lists go by their id in small letters.
  const named = (line: TakenOffLine, id: string) => (line === "list|" ? id.toLowerCase() : id);
  return {
    at: (line, id) =>
      Object.entries(takenOffIn(store(line))).find(([held]) => named(line, held) === id)?.[1],
    elsewhere: (line, id) =>
      line === "watchlist|" && !accountOfTwo() ? takenElsewhereIn(store(line))[id] : undefined,
    stillOn: (line, id) => (line === "watchlist|" ? stillOnIn(store(line), id) : undefined),
    store: (line) => ({ name: store(line), lost: !readable(store(line), line) }),
    back: (line, ids) => noteBack(store(line), (id) => ids.has(named(line, id))),
  };
}
