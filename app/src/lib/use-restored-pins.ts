import { useEffect, useMemo, useRef, useState } from "react";
import type { RestoredPeople } from "@/components/profile-picker/new-pin";
import { restoreOver } from "./backup-finish";
import { noteNewPin } from "./cloud/children";
import { pinIsNeeded } from "./pin-needed";
import type { Profile } from "./profiles";
import { isRestoredKept, writeRestored } from "./restored-roster";
import { PROFILES_KEY } from "./settings/profile-store";
import { setItemWithRecovery } from "./storage-recovery";

type Roster = { profiles: Profile[] };

const read = (): Roster | null => {
  try {
    const roster = JSON.parse(localStorage.getItem(PROFILES_KEY) ?? "null") as Roster | null;
    return Array.isArray(roster?.profiles) ? roster : null;
  } catch {
    return null;
  }
};

/** The first grown-up who had a PIN where the backup came from, the main profile before all others. */
const nextOf = (people: readonly Profile[], skipped: readonly string[] = []): Profile | null => {
  const waiting = people.filter(
    (one) => pinIsNeeded(one) && (one.isPrimary || !one.kid) && !skipped.includes(one.id),
  );
  return waiting.find((one) => one.isPrimary) ?? waiting[0] ?? null;
};

/**
 * New PINs for the grown-ups of a backup, right after it was restored and before the app starts again
 * (`startAgain`). Until then the running app has the old list of profiles, so the restored one is read
 * from storage, where nothing else writes meanwhile (restored-roster.ts).
 */
export function useRestoredPins(startAgain: () => void) {
  const [people, setPeople] = useState<readonly Profile[]>([]);
  const [proven, setProven] = useState(false);
  /** Who said "Later". They get their PIN when the profile is opened. */
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  const who = nextOf(people, skipped);
  // Nothing done in Pier would be kept without a new start, so the page is never left without one.
  const start = useRef(startAgain);
  start.current = startAgain;
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      // Not in the middle of a restore. React's strict mode takes a page away and puts it back at once.
      void restoreOver().then(() => {
        if (!shown.current && isRestoredKept()) start.current();
      });
    };
  }, []);

  const restored = useMemo<RestoredPeople>(
    () => ({
      people,
      setPin: (id, passwordHash) => {
        const roster = read();
        if (!roster) return false;
        const profiles = roster.profiles.map((one) =>
          one.id === id ? { ...one, passwordHash } : one,
        );
        const text = JSON.stringify({ ...roster, profiles });
        return writeRestored(() => {
          // Looks at the stored list, where this PIN is still missing.
          noteNewPin(id);
          return setItemWithRecovery(PROFILES_KEY, text);
        });
      },
    }),
    [people],
  );

  return {
    /** Who gets a PIN now; null when nobody needs one. */
    who,
    restored,
    /** Whoever set a PIN here is a grown-up, and isn't asked for it before the next one. */
    proven,
    /** Right after the restore. False when there is nobody to ask for. */
    begin: (): boolean => {
      const all = read()?.profiles ?? [];
      setPeople(all);
      setProven(false);
      setSkipped([]);
      return nextOf(all) !== null;
    },
    /** `who` has a PIN now, and the next one is asked. */
    done: (): void => {
      const all = read()?.profiles ?? [];
      setPeople(all);
      setProven(true);
      if (!nextOf(all, skipped)) startAgain();
    },
    /** `who` gets one another time, and the next one is asked. */
    later: (): void => {
      if (!who) return startAgain();
      const over = [...skipped, who.id];
      setSkipped(over);
      if (!nextOf(people, over)) startAgain();
    },
    leave: startAgain,
  };
}
