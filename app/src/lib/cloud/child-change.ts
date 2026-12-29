import type { Json, SyncItems } from "@/lib/tv-link/sync";

/**
 * What another device made of a child's profile (BUG 603). How it is stored and asked:
 * swarm/plans/profile-arrives-locked.md, part 8. The same on every app.
 */
export type ChildChange = { age: number } | "grown" | "gone";

/** Beside a profile's card, as `by|<profile>`: who made it so. */
export type ChildMark = {
  id: string;
  /** The device's name. */
  from: string;
  is: ChildChange;
  /** Made with a grown-up's PIN; `who` is the shared id of that grown-up. */
  ok: boolean;
  who?: string;
};

export const BY = "by|";
/** `pinned|<grown-up>`: somebody set a first PIN by hand, and where. */
export const PINNED = "pinned|";
export const NAME_MAX = 40;

/** Two cards say the same about a child when these texts are the same. */
export const changeText = (change: ChildChange | null): string => JSON.stringify(change);

/** `kid`: as this app reads it from the card. */
export const changeOf = (
  card: Json | undefined,
  kid: { age: number } | null,
): ChildChange | null =>
  card === undefined ? null : card === null ? "gone" : kid ? { age: kid.age } : "grown";

export function readMark(value: Json | undefined): ChildMark | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, from, is, ok, who } = value;
  if (typeof id !== "string" || !id || id.length > 64) return null;
  const age = is && typeof is === "object" && !Array.isArray(is) ? is.age : null;
  const change = is === "gone" || is === "grown" ? is : typeof age === "number" ? { age } : null;
  if (!change) return null;
  return {
    id,
    from: typeof from === "string" ? from.trim().slice(0, NAME_MAX) : "",
    is: change,
    ok: ok === true,
    ...(typeof who === "string" ? { who } : null),
  };
}

/** The mark of this profile. It only counts while it fits the card: an older Pier leaves it as it was. */
export function markFor(
  items: SyncItems,
  id: string,
  change: ChildChange | null,
): ChildMark | null {
  const mark = readMark(items[BY + id]?.v);
  return mark && changeText(mark.is) === changeText(change) ? mark : null;
}

/** What is said once about a first PIN: the profile here, and where it was set. */
export type PinNews = { id: string; profile: string; from: string };

export function readPinned(value: Json | undefined): { id: string; from: string } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, from } = value;
  if (typeof id !== "string" || !id || id.length > 64) return null;
  return { id, from: typeof from === "string" ? from.trim().slice(0, NAME_MAX) : "" };
}
