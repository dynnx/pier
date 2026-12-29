import {
  activeProfileId,
  getNuvioActiveSlot,
  isNuvioProviderActive,
  primaryProfileId,
  profilesHere,
} from "@/lib/active-profile-id";
import { nuvioSaysChild } from "@/lib/child-open";
import { setItemWithRecovery } from "@/lib/storage-recovery";

// Books, followed and blocked artists and the recent collections are kept per profile. They used
// to be one list for everybody. That list stays as it was and is never written again: who was here
// then goes on from it until their own first change, which writes the whole list under their name.
// A profile made later starts empty, and so does a child: nothing says what is in a parent's books.

/** Who was here when the lists stopped being shared. */
export const OWN_LISTS_KEY = "harbor.own-lists.v1";

export type Person = { id: string; isPrimary?: boolean; kid?: unknown };
type Note = {
  people: string[];
  kids: string[];
  /** Who was made since, with this version. */
  later?: string[];
  /** What each shared list held at the last start, see takeFromShared. */
  seen?: Record<string, string[]>;
};

const peopleHere = () => profilesHere() as readonly Person[];

function readNote(): Note | null {
  try {
    const note = JSON.parse(localStorage.getItem(OWN_LISTS_KEY) ?? "null") as Note;
    return Array.isArray(note.people) && Array.isArray(note.kids) ? note : null;
  } catch {
    return null;
  }
}

/** What is noted, or would be now. Null while the list of profiles can't be read. */
function whoWasHere(): Note | null {
  const people = peopleHere();
  const known = readNote();
  // Noted before there were profiles, when there was one person: that is the first one now.
  if (known && (known.people.length > 0 || people.length === 0)) return known;
  if (people.length === 0 && localStorage.getItem("harbor.profiles.v1") !== null) return null;
  const was = known ? people.filter(({ isPrimary }) => isPrimary) : people;
  return {
    ...known,
    people: was.map(({ id }) => id),
    kids: was.filter(({ kid }) => kid).map(({ id }) => id),
  };
}

/** Notes who is here, once: at the start, and before a restore brings others. */
export function noteOwnLists(): void {
  save(whoWasHere());
}

function save(note: Note | null): void {
  if (!note) return;
  const text = JSON.stringify(note);
  if (localStorage.getItem(OWN_LISTS_KEY) !== text) setItemWithRecovery(OWN_LISTS_KEY, text);
}

const unknownTo = ({ people, later = [] }: Note) =>
  peopleHere().filter(({ id }) => !people.includes(id) && !later.includes(id));

/** Notes who was made with this version. To call whenever the profiles changed. */
export function noteNewPeople(): void {
  if (!readNote()) return;
  // The first one goes on from what was there before there were profiles.
  noteOwnLists();
  const note = readNote()!;
  if (note.people.length === 0) return;
  const more = unknownTo(note).map(({ id }) => id);
  if (more.length > 0) save({ ...note, later: [...(note.later ?? []), ...more] });
}

/** The same at the start, where somebody unknown was made while an older version ran here. */
export function startOwnLists(): void {
  noteOwnLists();
  const note = readNote();
  if (!note) return;
  const more = note.people.length > 0 ? unknownTo(note) : [];
  if (more.length > 0)
    save({
      ...note,
      people: [...note.people, ...more.map(({ id }) => id)],
      kids: [...note.kids, ...more.filter(({ kid }) => kid).map(({ id }) => id)],
    });
  window.addEventListener("harbor:profiles-updated", noteNewPeople);
}

/**
 * An older version, after going back to it or with a backup of this one, saves in the shared list.
 * What that holds more than at the last start goes to everybody who doesn't see it, but to no
 * child. `marks` tells its entries apart, and `own` are the lists people have by now. Gives the new
 * ones and who gets them; `done` is to be called once they are there.
 */
export function takeFromShared(
  base: string,
  marks: string[],
  own: ReadonlyArray<{ id: string; marks: string[] }>,
  kidsToo = false,
): { fresh: Set<string>; owners: string[]; done: () => void } {
  const seen = readNote()?.seen?.[base];
  // A backup came without the note, but with everybody's lists: all that was in the shared one.
  const known = new Set(seen ?? (own.length > 0 ? own.flatMap((list) => list.marks) : marks));
  return {
    fresh: new Set(marks.filter((mark) => !known.has(mark))),
    owners: listOwners().filter(
      (id) =>
        id !== "default" &&
        (kidsToo || !isChild(id)) &&
        (own.some((list) => list.id === id) || !goesOn(id, kidsToo)),
    ),
    done: () => {
      const note = readNote();
      if (note) save({ ...note, seen: { ...note.seen, [base]: marks } });
    },
  };
}

/** A child on Nuvio: by what is set here, also when that is "no", else by what Nuvio says. */
function isNuvioChild(slot: number): boolean {
  if (slot === 1) return false;
  try {
    const kid: unknown = JSON.parse(localStorage.getItem(`harbor.nuvio.kid.${slot}`) ?? "null");
    if (kid || kid === false) return !!kid;
  } catch {
    // Something is set for a child, which can't be read.
    return true;
  }
  return nuvioSaysChild(slot);
}

function nuvioKid(): string | null {
  if (!isNuvioProviderActive()) return null;
  const slot = getNuvioActiveSlot();
  return isNuvioChild(slot) ? `nuvio-${slot}` : null;
}

/** The open profile of this app. "default" is before there were profiles, with the shared lists. */
export function pierOwner(): string {
  const id = activeProfileId();
  return id === "default" ? primaryProfileId() || id : id;
}

/** Whose lists are open. */
export const listOwner = (): string => nuvioKid() ?? pierOwner();

export const ownListKey = (base: string, id = listOwner()): string =>
  id === "default" ? base : `${base}.${id}`;

/**
 * Whether someone without a list of their own goes on from the shared one. `kidsToo` is for a list
 * that only keeps things out.
 */
export function goesOn(id: string, kidsToo = false, people = peopleHere()): boolean {
  if (id === "default") return true;
  if (id.startsWith("nuvio-")) return kidsToo;
  const person = people.find((one) => one.id === id);
  const note = whoWasHere();
  // Not knowing is not the same as nothing.
  if (!note) return kidsToo || !person?.kid;
  const was = note.people.includes(id) || (note.people.length === 0 && !!person?.isPrimary);
  return was && (kidsToo || (!person?.kid && !note.kids.includes(id)));
}

const isChild = (id: string): boolean =>
  id.startsWith("nuvio-") || !!peopleHere().find((one) => one.id === id)?.kid;

/** Whose lists are open and what they can hold: someone can become a child while they are. */
export const listView = (kidsToo = false, id = listOwner()): string =>
  `${id}|${goesOn(id, kidsToo)}`;

/** Somebody's list, or the shared one they go on from. */
export function readOwnList(
  base: string,
  id = listOwner(),
  { older, kidsToo }: { older?: string; kidsToo?: boolean } = {},
): string | null {
  const own = localStorage.getItem(ownListKey(base, id));
  if (own !== null || !goesOn(id, kidsToo)) return own;
  return localStorage.getItem(base) ?? (older ? localStorage.getItem(older) : null);
}

/** Calls back when somebody else takes over, or the profiles changed. */
export function onListOwner(job: () => void): void {
  if (typeof window === "undefined" || !window.addEventListener) return;
  for (const name of [
    "harbor:active-profile-changed",
    "harbor:profiles-updated",
    "harbor:nuvio-profiles-updated",
    "harbor:nuvio-profile-changed",
    "harbor:nuvio-state-changed",
    "harbor:account-provider-changed",
  ])
    window.addEventListener(name, job);
}

const BOOK_LISTS = [
  "harbor.ebook.library.v1",
  "harbor.ebook.favorites.v1",
  "harbor.ebook.read-later.v1",
];
export const HIDDEN_RECENTS_KEY = "harbor.music.recents.hidden.v1";

/** The lists that are text in localStorage. The Music ones in files are in music/backup-lists.ts. */
export const TEXT_LISTS = [...BOOK_LISTS, HIDDEN_RECENTS_KEY];

/** Everybody whose lists can be told apart. "default" is from before there were profiles. */
export function listOwners(): string[] {
  const ids = peopleHere().map(({ id }) => id);
  // Nuvio has no more places than six.
  const kids = [1, 2, 3, 4, 5, 6].filter(isNuvioChild).map((slot) => `nuvio-${slot}`);
  return [...(ids.length > 0 ? ids : ["default"]), ...kids];
}

/** To call when a profile is deleted. The list it once shared stays, for the others. */
export async function forgetOwnLists(id: string): Promise<void> {
  if (!id || id === "default") return;
  for (const base of [...TEXT_LISTS, "harbor.ebook.changes.v1", "harbor.own-channels.v1"])
    localStorage.removeItem(`${base}.${id}`);
  const { forgetOwnMusicLists } = await import("./music/backup-lists");
  await forgetOwnMusicLists(id);
}
