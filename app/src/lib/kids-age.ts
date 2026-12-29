import { useEffect, useSyncExternalStore } from "react";
import { DEFAULT_KID, useActiveKid, useProfiles, type Profile } from "./profiles";

export const KIDS_AGES = [3, 5, 7, 9, 12] as const;
export type KidsAge = (typeof KIDS_AGES)[number];

// A kid's own profile says how old they are. This is the choice for everybody else
// on this device, and once was the only one Big Picture had.
const KEY = "harbor.kids.age";
const ADOPTED_KEY = "harbor.kids.age.adopted";
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
function listen(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function stored(): KidsAge | null {
  try {
    const raw = Number(localStorage.getItem(KEY));
    return KIDS_AGES.find((age) => age === raw) ?? null;
  } catch {
    return null;
  }
}

function store(age: KidsAge): void {
  try {
    localStorage.setItem(KEY, String(age));
  } catch {
    /* the choice lasts until the page is left */
  }
  tell();
}

/**
 * Kid profiles that never had an age chosen, and so showed the device's choice in Big Picture. Only
 * a lower one: an update never lets a child see more.
 */
export function kidsToAdopt(
  profiles: ReadonlyArray<Pick<Profile, "id" | "kid">>,
  chosen: number | null,
): string[] {
  if (chosen === null || chosen >= DEFAULT_KID.age) return [];
  return profiles
    .filter((p) => p.kid?.age === DEFAULT_KID.age && !p.id.startsWith("nuvio-"))
    .map((p) => p.id);
}

const useDeviceAge = () => useSyncExternalStore(listen, stored, () => null);

/**
 * The age a grown-up set for the child whose profile is open, or null in a grown-up's. Lists, title
 * pages, links and playing all go by this one. It changes only where a grown-up edits the profile.
 */
export function useKidLimit(): number | null {
  const kid = useActiveKid();
  const device = useDeviceAge();
  if (!kid) return null;
  // A child only Nuvio calls one has no age set in Pier: what this device showed so far counts.
  return kid === DEFAULT_KID ? (device ?? kid.age) : kid.age;
}

/** A lower step a child chose to look at, for as long as Pier runs. */
let step: { profile: string; age: number } | null = null;

/**
 * The age the kids' page shows titles for. For a grown-up any, kept for this device. For a child a
 * step up to their limit, which only narrows that page.
 */
export function useKidsAge(): { age: number; ages: KidsAge[]; setAge: (age: KidsAge) => void } {
  const { profiles, activeId, updateProfile } = useProfiles();
  const device = useDeviceAge();
  const limit = useKidLimit();
  useSyncExternalStore(
    listen,
    () => step,
    () => step,
  );

  useEffect(() => {
    if (device === null) return;
    try {
      if (localStorage.getItem(ADOPTED_KEY)) return;
      localStorage.setItem(ADOPTED_KEY, "1");
    } catch {
      // Not remembered means it would happen again and undo a later choice, so it waits for room.
      return;
    }
    for (const id of kidsToAdopt(profiles, device)) {
      const kid = profiles.find((p) => p.id === id)?.kid;
      if (kid) updateProfile(id, { kid: { ...kid, age: device } });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (limit === null)
    return { age: device ?? DEFAULT_KID.age, ages: [...KIDS_AGES], setAge: store };
  return {
    age: step && step.profile === activeId ? Math.min(step.age, limit) : limit,
    ages: KIDS_AGES.filter((age) => age <= limit),
    setAge: (age) => {
      step = { profile: activeId ?? "", age };
      tell();
    },
  };
}

/** Under seven: films rated G, and shows made for children only. */
export function kidsCap(age: number): { age: number; movie: "G" | "PG"; kidsGenreTv: boolean } {
  return { age, movie: age < 7 ? "G" : "PG", kidsGenreTv: age < 7 };
}
