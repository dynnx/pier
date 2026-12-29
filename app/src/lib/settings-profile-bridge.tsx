import { useEffect } from "react";
import { clearPickerCache } from "./picker-cache";
import { useChildOpen } from "./child-open";
import { useProfiles } from "./profiles";
import { useSettings } from "./settings";
import { loadEffective } from "./settings/profile-store";
import { tidyChildFilters } from "./streams/child-filter";

export function SettingsProfileBridge() {
  const { activeProfile, profiles } = useProfiles();
  const { settings, switchProfile } = useSettings();
  const child = useChildOpen();
  const isNuvio = settings.accountProvider === "nuvio";

  useEffect(() => {
    // In Nuvio mode, all profiles share the user's unified Harbor app settings.
    // In Stremio mode, handle per-profile settings switching if active.
    if (!isNuvio && activeProfile) {
      switchProfile(activeProfile.id, activeProfile.settingsLinked !== false);
    }
  }, [isNuvio, activeProfile?.id, activeProfile?.settingsLinked, switchProfile]);

  useEffect(() => {
    tidyChildFilters(
      profiles,
      (one) => loadEffective(one.id, isNuvio || one.settingsLinked !== false).activeStreamFilterId,
    );
  }, [profiles, isNuvio]);

  // Lists of sources found for one person are not for the next, who may have a filter. The same
  // when the open profile is made a child's.
  useEffect(() => clearPickerCache(), [activeProfile?.id, child]);

  return null;
}
