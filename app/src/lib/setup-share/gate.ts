import { leaveOwner } from "@/lib/cloud/arrived";
import { leavePin } from "@/lib/grown-up-pin";
import { askParentToSwitch, kidLockOf, kidPinAwaited } from "@/lib/kid-lock";
import { nuvioPinsCheck } from "@/lib/nuvio/nuvio-profiles";
import type { Profile } from "@/lib/profiles";

/**
 * A child's profile changes its look only once a grown-up's PIN was typed, as with its limits. False
 * when there is no PIN anywhere that could be asked for: then nothing happens.
 */
export function askGrownUp(
  profiles: readonly Profile[],
  child: Profile,
  change: () => void,
): boolean {
  const nuvio = child.id.startsWith("nuvio-");
  const asks =
    kidLockOf(child) ||
    leavePin(profiles, child, nuvio ? nuvioPinsCheck : undefined) ||
    (!nuvio && (leaveOwner(profiles, child) || kidPinAwaited(child)));
  if (!asks) return false;
  askParentToSwitch({ limits: true, change });
  return true;
}
