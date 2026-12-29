import { ParentalPinModal } from "@/components/parental-pin-modal";
import { pinCheck } from "@/lib/pin-tries";
import type { AccountMenuController } from "./use-account-menu";

/** Asks for the parent PIN before a kid's profile gives way to another Nuvio profile. */
export function NuvioKidLock({ ctrl }: { ctrl: AccountMenuController }) {
  const target = ctrl.pendingNuvioSwitch;
  const hash = ctrl.activeKid?.parentPinHash;
  if (!target || !hash) return null;
  return (
    <ParentalPinModal
      mode={{
        kind: "unlock",
        onUnlock: () => {
          ctrl.setPendingNuvioSwitch(null);
          // A target with a PIN of its own still asks for it.
          ctrl.switchNuvio(target, true);
        },
        onCancel: () => ctrl.setPendingNuvioSwitch(null),
      }}
      verify={pinCheck(hash)}
      kids
    />
  );
}
