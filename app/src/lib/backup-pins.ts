import { PIN_NEEDED } from "./pin-needed";

type Kid = { parentPinHash?: string | null; pinNeeded?: boolean; pinWanted?: boolean };
type Person = {
  isPrimary?: boolean;
  passwordHash?: string | null;
  kid?: Kid | null;
  pinNeeded?: boolean;
};

function read(text: string | undefined): object | null {
  try {
    const value: unknown = JSON.parse(text ?? "null");
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function eachPerson(text: string, change: (person: Person) => Person): string {
  const state = read(text) as { profiles?: unknown } | null;
  if (!state || !Array.isArray(state.profiles)) return text;
  const profiles = state.profiles.map((one) =>
    one && typeof one === "object" ? change(one) : one,
  );
  return JSON.stringify({ ...state, profiles });
}

const withoutParentPin = ({ pinWanted: _, ...kid }: Kid): Kid => ({
  ...kid,
  parentPinHash: null,
  pinNeeded: true,
});

/**
 * No PIN goes into a file, also not as a hash: four digits are soon tried through. The file only says
 * who had one.
 */
export function leaveOutPins(data: Record<string, string>, roster: string): void {
  if (data[roster] != null)
    data[roster] = eachPerson(data[roster], (person) => {
      const { passwordHash, kid } = person;
      if (!passwordHash && !kid?.parentPinHash) return person;
      return {
        ...person,
        passwordHash: null,
        pinNeeded: true,
        ...(kid?.parentPinHash ? { kid: withoutParentPin(kid) } : null),
      };
    });
  for (const key of Object.keys(data)) {
    // Nuvio keeps those PINs itself and says who has one. This is only for when it can't be reached.
    if (key.startsWith("harbor.nuvio.pin_cache.")) delete data[key];
    if (!/^harbor\.nuvio\.kid\.\d+$/.test(key)) continue;
    const kid = read(data[key]) as Kid | null;
    if (kid?.parentPinHash) data[key] = JSON.stringify(withoutParentPin(kid));
  }
}

/** Who is new on this device and had a PIN gets one here before the profile opens. */
export const askForNewPins = (roster: string): string =>
  eachPerson(roster, ({ pinNeeded, ...person }) => {
    if (pinNeeded !== true) return person;
    if (person.kid && !person.isPrimary)
      return person.kid.parentPinHash ? person : { ...person, kid: withoutParentPin(person.kid) };
    return { ...person, passwordHash: person.passwordHash || PIN_NEEDED };
  });
