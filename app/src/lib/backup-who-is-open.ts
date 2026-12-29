// Whose profile is open after a restore. A backup says who was there when it was made, and that one's
// profile must not open for whoever is here now: a parent PIN keeps a child in, and a restore would
// be the way out.

type Person = { id?: string; kid?: object | null; passwordHash?: string | null };
type Pier = { profiles?: Person[]; activeId?: string | null };
type Place = { profile_index: number; pin_enabled?: boolean };
type Nuvio = {
  session?: { user?: { id?: string } } | null;
  profiles?: Place[];
  activeProfileIndex?: number;
};

function read<T extends object>(text: string | null | undefined): T | null {
  try {
    const value: unknown = JSON.parse(text ?? "null");
    return value && typeof value === "object" ? (value as T) : null;
  } catch {
    return null;
  }
}
/** Who had their profile open when the file was made. */
export const openIn = (file: string | undefined): string | null =>
  read<Pier>(file)?.activeId ?? null;
const list = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : []);

/**
 * The profile that is open here stays open. When it is gone nobody's is, and "Who's watching?" comes
 * up. Only a new device takes it from the file, as the empty profile it started with made room, and a
 * PIN is asked there too.
 */
export function keepWhoIsOpen(file: string, own: string | null): string {
  const theirs = read<Pier>(file);
  const mine = read<Pier>(own);
  if (!theirs) return file;
  const people = list(mine?.profiles);
  const stays = list(theirs.profiles).some((one) => !!one.id && one.id === mine?.activeId);
  const isNew = people.length <= 1 && !people.some((one) => one.kid);
  const opens = list(theirs.profiles).find((one) => one.id === theirs.activeId);
  if (!stays && isNew && !opens?.passwordHash) return file;
  return JSON.stringify({ ...theirs, activeId: stays ? mine?.activeId : null });
}

/** The same for Nuvio, which counts places. 0 is nobody's. */
export function keepWhoIsOpenOnNuvio(file: string, own: string | null): string {
  const theirs = read<Nuvio>(file);
  const mine = read<Nuvio>(own);
  if (!theirs) return file;
  if (!mine || (!mine.session && list(mine.profiles).length === 0)) {
    const opens = list(theirs.profiles).find(
      (one) => one.profile_index === (theirs.activeProfileIndex || 1),
    );
    return opens?.pin_enabled ? JSON.stringify({ ...theirs, activeProfileIndex: 0 }) : file;
  }
  const [me, them] = [mine, theirs].map((state) => state.session?.user?.id);
  const profiles = list(theirs.profiles);
  const slot = mine.activeProfileIndex || 1;
  const at = (one: Place) => one.profile_index === slot;
  // Somebody else's account has other people in the same places.
  if (me && them && me !== them) return JSON.stringify({ ...theirs, activeProfileIndex: 0 });
  // Made here after the backup: it is not in the file's list, and Nuvio sends its own later.
  const open = list(mine.profiles).find(at);
  if (open && profiles.length > 0 && !profiles.some(at)) profiles.push(open);
  const stays = slot === 1 || profiles.length === 0 || profiles.some(at);
  return JSON.stringify({ ...theirs, profiles, activeProfileIndex: stays ? slot : 0 });
}
