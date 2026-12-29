import { createPortal } from "react-dom";
import { useView } from "@/lib/view";
import { useBpT } from "./bp-i18n";
import { BpsButton, BpsDialog } from "./studio";

/** The television's together-leave-for-live-modal.tsx, which a remote cannot reach. */
export function BpLeaveParty() {
  const { pendingLiveSrc, confirmLeavePartyForLive, cancelLeavePartyForLive } = useView();
  const t = useBpT();
  const root = document.querySelector<HTMLElement>("[data-bp-root]:not([data-bp-player-surface])");
  if (!pendingLiveSrc || !root) return null;
  return createPortal(
    <BpsDialog
      title={t("Watch Live TV?")}
      description={t(
        "Live TV can't be synced in a watch party, so playing {name} will leave your party. Everyone else can keep watching together.",
        { name: pendingLiveSrc.title || t("this channel") },
      )}
      width="640px"
      onClose={cancelLeavePartyForLive}
      actions={
        <>
          <BpsButton tone="primary" onSelect={cancelLeavePartyForLive}>
            {t("Stay in party")}
          </BpsButton>
          <BpsButton onSelect={confirmLeavePartyForLive}>{t("Leave & watch live")}</BpsButton>
        </>
      }
    />,
    root,
  );
}
