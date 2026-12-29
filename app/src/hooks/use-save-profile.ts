import { useMemo } from "react";
import { useActiveKid, useProfiles } from "@/lib/profiles";
import type { SaveProfile } from "@/lib/games/save-engine";

/** The open profile the way the save engine knows it. */
export function useSaveProfile(): SaveProfile {
  const { activeProfile } = useProfiles(),
    child = !!useActiveKid();
  const id = activeProfile?.id ?? "default",
    name = activeProfile?.name ?? "";
  return useMemo(() => ({ id, name, child }), [id, name, child]);
}
