import { anyGrownUpPin } from "@/lib/any-grown-up-pin";
import { lockOwner } from "@/lib/cloud/arrived";
import { chooseAction } from "@/lib/confirm-action";
import { DAILY_LIMITS } from "@/lib/daily-limits";
import { nuvioKidKey } from "@/lib/kid-lock";
import type { PinCheck } from "@/lib/pin-tries";
import { useProfiles, type Profile } from "@/lib/profiles";
import type { BpControl, BpT } from "./bp-settings-catalog";

const ID = "dailyLimit:";
const NONE = "none";

export const bpIsDailyLimit = (id: string): boolean => id.startsWith(ID);

/** A choice that waits for a grown-up's PIN. */
export type BpLimitChange = { child: Profile; check: PinCheck | null; save: () => void };

/** The rows on how long each child may watch a day, in Setup. Not for a child. */
export function useBpDailyLimits(
  t: BpT,
  kid: boolean,
): {
  controls: BpControl[];
  /** "elsewhere": nobody can be asked here before a PIN is set, and Pier says so. */
  change: (id: string, value: string) => BpLimitChange | "elsewhere" | null;
} {
  const { profiles, activeProfile, updateProfile } = useProfiles();
  const children = kid ? [] : profiles.filter((one) => one.kid && !one.isPrimary);
  return {
    controls: children.map((child) => ({
      kind: "options",
      id: `${ID}${child.id}`,
      label: `${t("Daily watch time")}: ${child.name}`,
      value: String(child.kid!.curfewMinutes ?? NONE),
      options: DAILY_LIMITS.map(({ label, v }) => ({ value: String(v ?? NONE), label: t(label) })),
      notes: [
        t("Each device counts its own time."),
        t("Casting is counted when Pier opens again."),
      ],
    })),
    change: (id, value) => {
      const child = children.find((one) => `${ID}${one.id}` === id);
      const minutes = value === NONE ? null : Number(value);
      if (!child?.kid || child.kid.curfewMinutes === minutes) return null;
      const next = { ...child.kid, curfewMinutes: minutes };
      const check = anyGrownUpPin(profiles);
      if (!check && lockOwner(profiles, child)) {
        void chooseAction({
          title: t("A grown-up's PIN was set on another device. Set one for {name} here first.", {
            name: activeProfile?.name ?? "",
          }),
          message: "",
          confirmLabel: t("OK"),
          single: true,
        });
        return "elsewhere";
      }
      return {
        child,
        check,
        save: () => {
          if (!child.id.startsWith("nuvio-")) return updateProfile(child.id, { kid: next });
          // Nuvio knows nothing of a daily limit, so Pier keeps it beside the profile.
          localStorage.setItem(nuvioKidKey(child.id.slice("nuvio-".length)), JSON.stringify(next));
          window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));
        },
      };
    },
  };
}
