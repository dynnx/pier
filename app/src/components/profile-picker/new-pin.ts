import { useState } from "react";
import { noteNewPin } from "@/lib/cloud/children";
import { grownUpCheck, leavesPinToGrownUp, type GrownUpPin } from "@/lib/grown-up-pin";
import { keptPins } from "@/lib/kept-pin";
import { hashProfilePassword, rememberProfilePin } from "@/lib/profile-password";
import { useProfiles, type Profile } from "@/lib/profiles";
import { writeRestored } from "@/lib/restored-roster";

/** The people of a backup that was just restored. The app itself knows them only after a new start. */
export type RestoredPeople = {
  people: readonly Profile[];
  /** False when there is no room to keep it. */
  setPin: (id: string, passwordHash: string) => boolean;
};

/**
 * A new PIN for a profile that had one where it came from. Where a grown-up here has a PIN, that one
 * comes first: `ask`. `parent`: a parent PIN was typed on the way here. `leave`: a child is here, and
 * a grown-up has to do this. `save` is false when it could not be kept.
 */
export function useNewPin(profile: Profile, parent = false, restored?: RestoredPeople) {
  const { profiles, activeProfile, sessionUnlockedIds, updateProfile } = useProfiles();
  const [proven, setProven] = useState(parent);
  const people = restored?.people ?? profiles;
  const check = grownUpCheck(people, activeProfile, sessionUnlockedIds, undefined, keptPins());
  const ask: GrownUpPin | null = proven ? null : check.ask;
  return {
    ask,
    leave: !proven && !ask && leavesPinToGrownUp(people, activeProfile, profile),
    prove: () => setProven(true),
    save: async (pin: string) => {
      const passwordHash = await hashProfilePassword(pin);
      if (restored && !restored.setPin(profile.id, passwordHash)) return false;
      writeRestored(() => rememberProfilePin(profile.id, pin));
      if (!restored) {
        noteNewPin(profile.id);
        updateProfile(profile.id, { passwordHash });
      }
      return true;
    },
  };
}
