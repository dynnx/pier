import { useMemo } from "react";
import { backupOf, strangersIn, type Backup, type BackupPerson } from "@/lib/backup";
import { anyGrownUpPin } from "@/lib/grown-up-pin";
import { useActiveKid, useProfiles } from "@/lib/profiles";

type T = (key: string, values?: Record<string, string | number>) => string;

export type WhoseBackup = {
  /** To choose one of. Empty when there is one, or when the file doesn't say. */
  choices: BackupPerson[];
  question: (chosen: BackupPerson | null, t: T) => string;
  /** A child can't say that somebody else's things are to be added. */
  onlyGrownUps: boolean;
  /** What to restore, once it was answered. */
  of: (chosen: BackupPerson | null) => Backup;
};

/** The name of somebody in a file. Older files name nobody. */
export const personName = (person: BackupPerson, at: number, t: T): string =>
  person.name ?? t("Profile {n}", { n: at + 1 });

/** Asked before a backup is restored that knows nobody who is here. Null when it needs no question. */
export function useWhoseBackup(backup: Backup | null): WhoseBackup | null {
  const { activeProfile, profiles } = useProfiles();
  const kid = useActiveKid() !== null;
  const people = useMemo(() => (backup ? strangersIn(backup) : null), [backup]);
  if (!backup || !people) return null;
  const several = people.length > 1;
  const [alone] = people;
  return {
    choices: several ? people : [],
    question(chosen, t) {
      const me = activeProfile?.name || t("this profile");
      const from = several ? chosen : alone;
      if (from?.name)
        return t("This backup is from {name}. Add it to {me}?", { name: from.name, me });
      return several
        ? t("This backup is from several people. Whose part should be added to {me}?", { me })
        : t("This backup doesn't say whose it is. Add it to {me}?", { me });
    },
    onlyGrownUps: kid && anyGrownUpPin(profiles) !== null,
    of(chosen) {
      const from = several ? chosen : alone;
      return from ? backupOf(backup, from.id) : backup;
    },
  };
}
