import { DEFAULT_SECONDARY_PRIVILEGES } from "@/lib/settings/defaults";
import type { SecondaryProfilePrivileges, Settings } from "@/lib/settings/types";

export function getSecondaryPrivileges(
  settings?: Partial<
    Pick<Settings, "accountProvider" | "secondaryPrivileges" | "nuvioSecondaryPrivileges">
  > | null,
  isNuvioOverride?: boolean,
): SecondaryProfilePrivileges {
  let isNuvio = typeof isNuvioOverride === "boolean" ? isNuvioOverride : false;
  if (typeof isNuvioOverride !== "boolean") {
    if (settings?.accountProvider) {
      isNuvio = settings.accountProvider === "nuvio";
    } else {
      try {
        const explicit = localStorage.getItem("harbor.account-provider");
        isNuvio =
          explicit === "nuvio" ||
          Boolean(
            !explicit &&
            localStorage.getItem("harbor.settings.shared")?.includes('"accountProvider":"nuvio"'),
          );
      } catch {}
    }
  }

  let sharedBlob: {
    secondaryPrivileges?: Partial<SecondaryProfilePrivileges> | null;
    nuvioSecondaryPrivileges?: Partial<SecondaryProfilePrivileges> | null;
  } | null = null;
  try {
    const raw =
      localStorage.getItem("harbor.settings.shared") ?? localStorage.getItem("harbor.settings");
    if (raw) sharedBlob = JSON.parse(raw);
  } catch {}

  // The primary decides for everybody, so what all profiles share comes first: a profile with
  // settings of its own always has a copy too, and that one is as old as the profile.
  const field = isNuvio ? "nuvioSecondaryPrivileges" : "secondaryPrivileges";
  const chosen = sharedBlob?.[field] ?? settings?.[field];
  if (chosen) return { ...DEFAULT_SECONDARY_PRIVILEGES, ...chosen };

  return { ...DEFAULT_SECONDARY_PRIVILEGES };
}
