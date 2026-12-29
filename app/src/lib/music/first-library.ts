import {
  activeProfileId,
  getNuvioActiveSlot,
  isNuvioProviderActive,
  profilesHere,
} from "@/lib/active-profile-id";

/**
 * Whose songs are in the library without a name in it (`music.db`): those of the main profile,
 * from before every profile had its own. When somebody else becomes the main one they stay with
 * the same person. The file is never moved, since Music can have it open.
 */
export const FIRST_LIBRARY_KEY = "harbor.music.first-library.v1";

/**
 * `profile`: under whose name the library without a name goes. `stays`: somebody else has become the
 * main one, who has a library of their own since. `names`: people whose libraries were swapped, by
 * the name each one's goes under now.
 */
type Held = { profile: string; stays?: true; names?: Record<string, string> };

function read(): Held | null {
  try {
    const held = JSON.parse(localStorage.getItem(FIRST_LIBRARY_KEY) ?? "null") as Held | null;
    return held && typeof held.profile === "string" && held.profile ? held : null;
  } catch {
    return null;
  }
}

/** The name somebody's library goes under: their own, until it was given to somebody else. */
const nameIn = (held: Held | null, person: string) => held?.names?.[person] ?? person;
export const libraryName = (person: string) => nameIn(read(), person);

type Someone = { id: string; isPrimary?: boolean };
const mainOf = (people: readonly Someone[]) =>
  (people.find((one) => one.isPrimary) ?? people[0])?.id;

function peopleIn(roster: string | null | undefined): Someone[] {
  try {
    const { profiles } = JSON.parse(roster ?? "null") as { profiles?: unknown };
    return Array.isArray(profiles) ? profiles.filter((one) => typeof one?.id === "string") : [];
  } catch {
    return [];
  }
}

/** `next` is the list of profiles that is about to take the place of the one here. */
export function firstLibraryOwner(next?: string | null): string {
  const people = profilesHere();
  if (people.length === 0) return activeProfileId();
  const isHere = (id: string) => people.some((one) => one.id === id);
  const main = mainOf(people)!;
  const held = read();
  // Who isn't here any more made room for the new main one, who goes on with it.
  const profile =
    held && (held.stays || held.profile === main || isHere(held.profile)) ? held.profile : main;
  const nextMain = mainOf(peopleIn(next)) ?? main;
  // Somebody who was here before has a library of their own, also when the owner goes now.
  const stays = held?.stays || profile !== main || (nextMain !== profile && isHere(nextMain));
  if (held?.profile !== profile || !!held.stays !== stays)
    try {
      const now: Held = stays ? { ...held, profile, stays } : { profile };
      localStorage.setItem(FIRST_LIBRARY_KEY, JSON.stringify(now));
    } catch {
      // It is asked again the next time.
    }
  const swapped = Object.entries(held?.names ?? {}).find(([, name]) => name === profile);
  return swapped?.[0] ?? profile;
}

/**
 * Two people get each other's library, for where the songs changed hands before Pier kept count.
 * Nothing is moved or deleted. False when it could not be kept, and then nothing has changed.
 */
export function swapLibraries(one: string, other: string): boolean {
  firstLibraryOwner();
  const held = read();
  if (!held) return false;
  const names = { ...held.names, [one]: nameIn(held, other), [other]: nameIn(held, one) };
  try {
    const now: Held = { ...held, stays: true, names };
    localStorage.setItem(FIRST_LIBRARY_KEY, JSON.stringify(now));
    return true;
  } catch {
    return false;
  }
}

/**
 * Of the people on a Nuvio account only the first one had a library: the others all had one
 * together. Now everybody has their own, and that one stays under its name.
 */
export const NUVIO_LIBRARIES_KEY = "harbor.music.nuvio-libraries.v1";

/**
 * By place on the account. `own`: what this person's library is called, null for the one without a
 * name. `shared`: they have the one from before open. `tell`: they had it, and start empty now.
 */
type Place = { own?: string | null; shared?: true; tell?: true };
type Places = { shared: string; places: Record<string, Place> };

function readPlaces(): Places | null {
  try {
    const kept = JSON.parse(localStorage.getItem(NUVIO_LIBRARIES_KEY) ?? "null") as Places | null;
    return typeof kept?.shared === "string" && kept.places ? kept : null;
  } catch {
    return null;
  }
}

function keepPlaces(kept: Places): boolean {
  try {
    localStorage.setItem(NUVIO_LIBRARIES_KEY, JSON.stringify(kept));
    return true;
  } catch {
    return false;
  }
}

/** The people besides the first one for whom something is kept under these keys. */
const placesIn = (keys: readonly string[]): string[] => [
  ...new Set(keys.flatMap((key) => /(?:\.nuvio-|\.slot\.)([2-6])$/.exec(key)?.[1] ?? [])),
];

/** Who besides the first one ever used this device, by what the app kept for them. */
export function usedPlaces(): string[] {
  const used = new Set(placesIn(Object.keys(localStorage)));
  if (isNuvioProviderActive()) used.add(String(getNuvioActiveSlot()));
  used.delete("1");
  return [...used];
}

const firstLibrary = (): string =>
  libraryName(isNuvioProviderActive() ? activeProfileId() : firstLibraryOwner());

/** Decided once, at the first start with this: who was the only one to use it goes on with it. */
export function nuvioLibraries(): Places {
  const kept = readPlaces();
  if (kept) return kept;
  let used: string[];
  try {
    used = usedPlaces();
  } catch {
    // This runs while Pier starts, which has to go on. The next start decides it.
    return { shared: firstLibrary(), places: {} };
  }
  const mark: Place = used.length === 1 ? { shared: true } : { tell: true };
  const now: Places = {
    shared: firstLibrary(),
    places: Object.fromEntries(used.map((slot) => [slot, mark])),
  };
  if (profilesHere().length > 0) keepPlaces(now);
  return now;
}

/**
 * A backup brought the library from before to a device where it was decided already. `before`: who had
 * used that one until then; they keep what they have, and hear of it when the backup is theirs too.
 * `ownIn`: places with a library of their own in the backup.
 */
export function sharedCameBack(before: string[], keys: string[], ownIn: string[]): void {
  const kept = readPlaces();
  if (!kept) return;
  const alone = usedPlaces().length === 1;
  const places = { ...kept.places };
  for (const slot of placesIn(keys)) {
    const place = places[slot];
    if (place?.shared) continue;
    const goesOn = alone && !place && !before.includes(slot) && !ownIn.includes(slot);
    places[slot] = { ...place, ...(goesOn ? { shared: true } : { tell: true }) };
  }
  keepPlaces({ ...kept, places });
}

/** What the own library of the person in this place is called. */
export function nuvioLibrary(slot: number): string | null {
  const own = nuvioLibraries().places[slot]?.own;
  return own !== undefined ? own : slot === 1 ? null : `nuvio-${slot}`;
}

export const hasSharedLibrary = (slot: number): boolean => !!nuvioLibraries().places[slot]?.shared;

const changePlace = (kept: Places, slot: number, change: Place): boolean =>
  keepPlaces({ ...kept, places: { ...kept.places, [slot]: { ...kept.places[slot], ...change } } });

/** Opens the library from before for somebody, or their own again. False when it could not be kept. */
export const shareLibrary = (slot: number, shared: boolean): boolean =>
  changePlace(nuvioLibraries(), slot, { shared: shared || undefined, tell: undefined });

/** Whether this person still has to hear where the songs from before are. */
export const mustHearOfShared = (slot: number): boolean => !!nuvioLibraries().places[slot]?.tell;
export const heardOfShared = (slot: number): boolean =>
  changePlace(nuvioLibraries(), slot, { tell: undefined });

/** Whoever comes to this place next is somebody else. The songs stay on the disk. */
export function leaveNuvioLibrary(slot: number): void {
  const kept = nuvioLibraries();
  const own = `nuvio-${slot}-${Date.now().toString(36)}`;
  if (slot !== 1) keepPlaces({ ...kept, places: { ...kept.places, [slot]: { own } } });
}

/** Two people change places and take their songs along. */
export function swapNuvioLibraries(one: number, other: number): void {
  const kept = nuvioLibraries();
  const goes = (slot: number): Place => ({ ...kept.places[slot], own: nuvioLibrary(slot) });
  keepPlaces({ ...kept, places: { ...kept.places, [one]: goes(other), [other]: goes(one) } });
}

/** What the app calls the open profile's library. */
export function openLibrary(): string | null {
  const owner = firstLibraryOwner();
  if (!isNuvioProviderActive())
    return activeProfileId() === owner ? null : libraryName(activeProfileId());
  const slot = getNuvioActiveSlot();
  return hasSharedLibrary(slot) ? nuvioLibraries().shared : nuvioLibrary(slot);
}

/** Whether the open profile's songs are in the library without a name. */
export const hasFirstLibrary = (): boolean => openLibrary() === null;

/**
 * Whose music is open. Of the people on a Nuvio account only the first one goes by the name of the
 * profile here, so that a song from before this waits for that one.
 */
export const musicPerson = (): string =>
  isNuvioProviderActive() && getNuvioActiveSlot() > 1
    ? `nuvio-${getNuvioActiveSlot()}`
    : activeProfileId();
