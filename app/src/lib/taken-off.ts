// What a person took off a list on this device, by the store of that list and with the moment.
// The sync only tells the other devices about what is noted here. That something is no longer in
// a store says nothing by itself: it may have been emptied by a sign-out, written over by a backup,
// damaged, or too full.
// The note is made before the store is written, and a title that is there again has none.
// Whoever takes something off for a person has to note it. See `takenOffHere` for who reads it.

const PREFIX = "harbor.tvlink.takenoff.v1:";
const KEPT = 2000;
/** As long as the sync keeps a removal. */
const KEPT_MS = 90 * 86_400_000;

/** What each Stremio account had on its list at its last answer (see `stremio-listed`). */
export const LISTED = "harbor.stremio.listed.v1:";

/**
 * Taken off at a service by this device while it stays on the list here, by store and with the
 * moment. Another device would read the service's mark as taken off by the person.
 */
const STILL_ON = "harbor.tvlink.stillon.v1:";

export const takenOffKey = (store: string): string => PREFIX + store;

/** What only this device can say about removals; it doesn't belong in a backup. */
export const isTakenOffKey = (key: string): boolean =>
  key.startsWith(PREFIX) || key.startsWith(LISTED) || key.startsWith(STILL_ON);

/**
 * Taken off in the person's account with another app: `at` is that account's own time, and it was
 * still there at `since`.
 */
export type TakenElsewhere = { at: number; since: number };
type Note = number | TakenElsewhere;

const atOf = (note: Note): number => (typeof note === "number" ? note : note.at);

function notesIn(store: string, prefix = PREFIX): Record<string, Note> {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(prefix + store) ?? "{}");
    if (!held || typeof held !== "object" || Array.isArray(held)) return {};
    const real = (note: unknown): note is Note => {
      const { at, since } = (note ?? {}) as Partial<TakenElsewhere>;
      return Number.isFinite(note) || (Number.isFinite(at) && Number.isFinite(since));
    };
    return Object.fromEntries(
      Object.entries(held).filter((entry): entry is [string, Note] => real(entry[1])),
    );
  } catch {
    return {};
  }
}

/** What was taken off by hand here. */
export function takenOffIn(store: string): Record<string, number> {
  return Object.fromEntries(
    Object.entries(notesIn(store)).filter(
      (entry): entry is [string, number] => typeof entry[1] === "number",
    ),
  );
}

export function takenElsewhereIn(store: string): Record<string, TakenElsewhere> {
  return Object.fromEntries(
    Object.entries(notesIn(store)).filter(
      (entry): entry is [string, TakenElsewhere] => typeof entry[1] !== "number",
    ),
  );
}

function save(store: string, all: Record<string, Note>, prefix = PREFIX): void {
  try {
    const old = Date.now() - KEPT_MS;
    const kept = Object.entries(all)
      .filter(([, note]) => atOf(note) > old)
      .sort(([, a], [, b]) => atOf(b) - atOf(a));
    if (kept.length === 0) localStorage.removeItem(prefix + store);
    else
      localStorage.setItem(prefix + store, JSON.stringify(Object.fromEntries(kept.slice(0, KEPT))));
  } catch {
    // Without the note the others keep what was taken off here.
  }
}

export function noteTakenOff(store: string, ids: Iterable<string>, now = Date.now()): void {
  const gone = [...ids];
  if (gone.length === 0) return;
  save(store, { ...notesIn(store), ...Object.fromEntries(gone.map((id) => [id, now])) });
}

export function noteTakenElsewhere(store: string, gone: Record<string, TakenElsewhere>): void {
  if (Object.keys(gone).length > 0) save(store, { ...notesIn(store), ...gone });
}

/** These are there again, so taking them off is over. */
export function noteBack(store: string, isHere: (id: string) => boolean): void {
  const all = Object.entries(notesIn(store));
  const left = all.filter(([id]) => !isHere(id));
  if (left.length < all.length) save(store, Object.fromEntries(left));
}

export function noteStillOn(store: string, ids: Iterable<string>, now: number): void {
  const on = Object.fromEntries([...ids].map((id) => [id, now]));
  if (Object.keys(on).length > 0) save(store, { ...notesIn(store, STILL_ON), ...on }, STILL_ON);
}

export function stillOnIn(store: string, id: string): number | undefined {
  const note = notesIn(store, STILL_ON)[id];
  return typeof note === "number" ? note : undefined;
}
