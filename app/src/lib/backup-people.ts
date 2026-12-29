type Switches = Record<string, boolean> | null;
type Kid = { parentPinHash?: string | null };
type Person = {
  id?: string;
  isPrimary?: boolean;
  shareStremioWith?: string | null;
  settingsLinked?: boolean;
  passwordHash?: string | null;
  /** The file's word that there was a PIN (backup-pins.ts). */
  pinNeeded?: boolean;
  hideContent?: Switches;
  lockedTabs?: Switches;
  kid?: Kid | null;
};
type NuvioPlace = { profile_index: number; is_kids?: boolean };
type NuvioState = { session?: { user?: { id?: string } } | null; profiles?: NuvioPlace[] };

/** Where the app keeps the Nuvio account and its profiles (nuvio-client.ts), and did before. */
const NUVIO_STATE = "harbor.nuvio.state.v1";
const OLD_NUVIO_STATE = "harbor.nuvio.state";

/** The one that counts. The old one is only read as long as the new one isn't there. */
export const nuvioStateName = (get: (key: string) => string | null | undefined) =>
  !get(NUVIO_STATE) && get(OLD_NUVIO_STATE) ? OLD_NUVIO_STATE : NUVIO_STATE;

function read<T>(text: string | null | undefined): T | null {
  try {
    return JSON.parse(text ?? "null") as T | null;
  } catch {
    return null;
  }
}

function people(text: string | null | undefined): { state: object; profiles: Person[] } | null {
  const state = read<{ profiles?: unknown }>(text);
  if (!state || !Array.isArray(state.profiles)) return null;
  return { state, profiles: state.profiles.filter((one) => !!one && typeof one === "object") };
}

/** What is on in either of the two. */
function bothOn(mine: Switches | undefined, theirs: Switches | undefined): Switches | undefined {
  if (!mine || !theirs) return mine ?? theirs;
  const out = { ...theirs };
  for (const [name, on] of Object.entries(mine)) out[name] = on || theirs[name] === true;
  return out;
}

/**
 * Whoever is on this device keeps their PIN, or none, and stays a child, or none, exactly as here.
 * A child who could bring a PIN along in a file would be the one to set the first one. The pages
 * and titles a grown-up closed in the file are closed again, and nothing closed here opens.
 */
function keepLimits(person: Person, known: Person): Person {
  const child = !!known.kid || !!person.kid;
  return {
    ...person,
    // Not there in an old list, it has to stay so: the app fills it in when it starts.
    passwordHash: known.passwordHash,
    pinNeeded: undefined,
    kid: known.kid,
    hideContent: child ? known.hideContent : bothOn(known.hideContent, person.hideContent),
    lockedTabs: child ? known.lockedTabs : bothOn(known.lockedTabs, person.lockedTabs),
  };
}

const isLocked = (person: Person) =>
  !!person.passwordHash ||
  !!person.kid ||
  [person.hideContent, person.lockedTabs].some((one) => Object.values(one ?? {}).includes(true));

/** A child the file has no setting for. The same one the app shows for a child without any. */
const PLAIN_KID = JSON.stringify({ age: 7, curfewMinutes: null, parentPinHash: null });

/**
 * The same for Nuvio's profiles, whose settings are kept apart, one text for each place. When the
 * file has another account, gives what that changes besides what is in the file: null for a setting
 * of somebody who isn't in it.
 */
export function keepNuvioKids(
  data: Record<string, string>,
  own: (key: string) => string | null,
): Record<string, string | null> | null {
  const mine = read<NuvioState>(own(nuvioStateName(own)));
  const name = nuvioStateName((key) => data[key]);
  // Under the old name it doesn't take the place of the account that is here under the new one.
  const theirs = name === NUVIO_STATE || !own(NUVIO_STATE) ? read<NuvioState>(data[name]) : null;
  const [me, them] = [mine, theirs].map((state) => state?.session?.user?.id);
  const places = (state: NuvioState | null) =>
    Array.isArray(state?.profiles) ? state.profiles : [];
  if (me && them && me !== them) {
    // Somebody else's account has other people in the same places.
    const kids = new Set(places(theirs).map((one) => one.is_kids && one.profile_index));
    const change: Record<string, string | null> = {};
    for (let slot = 1; slot <= 6; slot++) {
      const [kid, tabs] = [`harbor.nuvio.kid.${slot}`, `harbor.nuvio.locked-tabs.${slot}`];
      // A damaged setting is none, and must not make a grown-up of a child. `false` does: a grown-up
      // chose that in Pier, whatever Nuvio says.
      if (!read<Kid | false>(data[kid]) && data[kid] !== "false") {
        delete data[kid];
        change[kid] = kids.has(slot) ? PLAIN_KID : null;
      }
      if (data[tabs] == null) change[tabs] = null;
    }
    return change;
  }
  const listed = new Map(places(mine).map((one) => [one.profile_index, one]));
  const inFile = new Map(places(theirs).map((one) => [one.profile_index, one]));
  // Nuvio has no more places than six.
  for (let slot = 1; slot <= 6; slot++) {
    const [kid, tabs] = [`harbor.nuvio.kid.${slot}`, `harbor.nuvio.locked-tabs.${slot}`];
    const child = !!read<Kid>(own(kid));
    // A child can be in neither list: the file didn't know it, and Nuvio hasn't sent its own yet.
    // Without any list here, what is kept for a place is all there is to go by.
    if (!listed.has(slot) && !(child && (listed.size === 0 || !inFile.has(slot)))) continue;
    const fromHere = [kid];
    const closed = bothOn(read<Switches>(own(tabs)), read<Switches>(data[tabs]));
    if (child || read<Kid>(data[kid])) fromHere.push(tabs);
    else if (closed) data[tabs] = JSON.stringify(closed);
    for (const key of Object.keys(data))
      if (key.startsWith("harbor.nuvio.pin_cache.") && key.endsWith(`.${slot}`)) fromHere.push(key);
    for (const key of fromHere) {
      const text = own(key);
      if (text != null) data[key] = text;
      else delete data[key];
    }
    const same = inFile.get(slot);
    if (same) same.is_kids = listed.get(slot)?.is_kids ?? child;
  }
  if (theirs) data[name] = JSON.stringify(theirs);
  return null;
}

/**
 * The profiles of a backup, for this device. Everybody who is here stays, as locked as they are,
 * and so does who uses whose Stremio account, since no backup holds a sign-in for it. Only the
 * empty profile that a new device starts with makes room for the ones of the file, unless those
 * are all children: one of them would be taken for the grown-up.
 */
export function keepAccounts(
  file: string,
  own: string | null,
  hasSomething: (profileId: string) => boolean,
): string {
  const theirs = people(file);
  const mine = people(own);
  if (!theirs || !mine) return file;
  const first = mine.profiles.find((person) => person.isPrimary);
  // From before there was a choice: everybody used the account of the first one.
  const sharesWith = (person: Person) =>
    person.shareStremioWith === undefined && !person.isPrimary
      ? (first?.id ?? null)
      : (person.shareStremioWith ?? null);
  const here = new Map(mine.profiles.map((person) => [person.id, person]));
  const there = new Set(theirs.profiles.map(({ id }) => id));
  const restored = theirs.profiles.map((person) => {
    const known = here.get(person.id);
    if (!known) return person;
    return {
      ...keepLimits(person, known),
      shareStremioWith: sharesWith(known),
      // What they made is kept with the settings they use, the shared ones or their own.
      settingsLinked: known.settingsLinked,
    };
  });
  const onlyChildren = restored.every((person) => person.kid);
  const missing = mine.profiles.filter(
    (person) =>
      typeof person.id === "string" &&
      person.id !== "" &&
      !there.has(person.id) &&
      (mine.profiles.length > 1 || onlyChildren || isLocked(person) || hasSomething(person.id)),
  );
  const profiles: Person[] = [
    ...restored,
    ...missing.map((person) => ({
      ...person,
      shareStremioWith: sharesWith(person),
      isPrimary: false,
    })),
  ];
  // The file's first one can be a child here. Then the first one of this device is it again.
  if (!profiles.some((person) => person.isPrimary && !person.kid)) {
    const grownUp =
      profiles.find((person) => person.id === first?.id && !person.kid) ??
      profiles.find((person) => !person.kid);
    if (grownUp) for (const person of profiles) person.isPrimary = person === grownUp;
  }
  return JSON.stringify({ ...theirs.state, profiles });
}
