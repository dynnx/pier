import { ParentalPinModal } from "@/components/parental-pin-modal";
import { useT } from "@/lib/i18n";
import { pinCheck } from "@/lib/pin-tries";
import { useActiveKid, useProfiles } from "@/lib/profiles";
import { useChildFilter } from "@/lib/streams/child-filter";

/** Turns the saved source filter off for the child who is watching, once the parent PIN is typed. */
export function ChildFilterQuestion({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { openPicker } = useProfiles();
  const { set } = useChildFilter();
  const hash = useActiveKid()?.parentPinHash;
  const onUnlock = () => {
    onClose();
    set(null);
  };
  return (
    <ParentalPinModal
      mode={
        hash
          ? { kind: "unlock", onUnlock, onCancel: onClose }
          : {
              kind: "note",
              action: t("Switch profile"),
              onAction: () => {
                onClose();
                openPicker();
              },
              onCancel: onClose,
            }
      }
      verify={hash ? pinCheck(hash) : undefined}
      reason={hash ? undefined : t("Ask a grown-up to switch profiles.")}
      kids
      onTop
    />
  );
}
