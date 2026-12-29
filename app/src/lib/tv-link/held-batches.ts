import type { SyncBook, SyncItems } from "./sync";

// Older apps tell a sign-out or a lost list as if everything in it had been taken off. One look
// gives all of that one identical time. Such a batch is remembered, and nothing is taken off.

/** A removal that was not carried out: its time as it was sent, and when it was last seen here. */
export type HeldRemovals = Record<string, { at: number; seen: number }>;

const LISTS = ["watch|", "watchlist|"] as const;
const SEEN_AGAIN_MS = 86_400_000;

const listOf = (key: string) => LISTS.find((list) => key.startsWith(list));

/** The title a key is about, the same for both lists; "" when it is about something else. */
function titleOf(key: string): string {
  const list = listOf(key);
  if (!list) return "";
  return key.slice(list.length, list === "watch|" ? key.lastIndexOf("|") : undefined);
}

/** When each title of a list last had something there. */
function present(items: readonly SyncItems[], list: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const rows of items)
    for (const [key, { at, v }] of Object.entries(rows))
      if (v !== null && listOf(key) === list)
        out.set(titleOf(key), Math.max(out.get(titleOf(key)) ?? 0, at));
  return out;
}

/** Which removals of `incoming` are not carried out. They are noted in the book. */
export function holdBatches(book: SyncBook, incoming: SyncItems, now: number): Set<string> {
  const out = new Set<string>();
  const groups = new Map<number, string[]>();
  for (const [key, { at, v, h }] of Object.entries(incoming))
    if (v === null && !h && titleOf(key)) groups.set(at, [...(groups.get(at) ?? []), key]);
  if (groups.size === 0) return out;

  const here = LISTS.map((list) => ({ list, titles: present([book.items], list) }));
  const later = new Map(LISTS.map((list) => [list, present([book.items, incoming], list)]));
  /** Something else of the title is as new as the removal, such as its next episode. */
  const goesOn = (key: string, at: number) =>
    (later.get(listOf(key) ?? "watch|")?.get(titleOf(key)) ?? 0) >= at;

  // A batch can come in parts, so what is held has its time for all that comes later.
  const heldTimes = new Set(Object.values(book.held ?? {}).map(({ at }) => at));
  for (const [at, keys] of groups) {
    const names = new Set(
      keys
        .filter((key) => later.get(listOf(key) ?? "watch|")?.get(titleOf(key)) !== at)
        .map(titleOf),
    );
    const going = new Set(
      keys.filter((key) => !goesOn(key, at)).map((key) => `${listOf(key)}${titleOf(key)}`),
    );
    const empties = here.some(
      ({ list, titles }) =>
        titles.size > 1 && [...titles.keys()].every((title) => going.has(`${list}${title}`)),
    );
    const batch = heldTimes.has(at) || names.size > 3 || (names.size > 1 && empties);
    if (!batch) continue;
    for (const key of keys) {
      if ((book.items[key]?.at ?? 0) >= at || goesOn(key, at)) continue;
      out.add(key);
      const was = book.held?.[key];
      if (was?.at === at && now - was.seen < SEEN_AGAIN_MS) continue;
      book.held = { ...book.held, [key]: { at, seen: now } };
    }
  }
  return out;
}

/** Forgets what something newer was accepted for, and what hasn't been sent for a long time. */
export function trimHeld(book: SyncBook, now: number, keptMs: number): void {
  if (!book.held) return;
  const left = Object.entries(book.held).filter(
    ([key, { at, seen }]) => (book.items[key]?.at ?? 0) < at && now - seen <= keptMs,
  );
  if (left.length > 0) book.held = Object.fromEntries(left);
  else delete book.held;
}

export function readHeld(raw: unknown): Pick<SyncBook, "held"> {
  if (!raw || typeof raw !== "object") return {};
  const rows = Object.entries(raw as HeldRemovals).filter(
    ([, row]) => typeof row?.at === "number" && typeof row.seen === "number",
  );
  return rows.length > 0 ? { held: Object.fromEntries(rows) } : {};
}
