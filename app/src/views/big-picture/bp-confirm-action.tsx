import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { resolveConfirmAction, type ConfirmActionState } from "@/lib/confirm-action";
import { useBpT } from "./bp-i18n";
import { BpsButton, BpsDialog } from "./studio";

const findRoot = () =>
  document.querySelector<HTMLElement>("[data-bp-root]:not([data-bp-player-surface])");

/** The television's confirm-action-modal.tsx, which lies under Big Picture and out of a remote's reach. */
export function BpConfirmAction({ state }: { state: ConfirmActionState }) {
  const t = useBpT();
  const root = findRoot();
  const [, drawAgain] = useState(0);
  // Pier may ask before Big Picture is there, or while it is drawn anew.
  useEffect(() => {
    const seen = new window.MutationObserver(() => {
      if (findRoot() !== root) drawAgain((n) => n + 1);
    });
    seen.observe(document.body, { childList: true, subtree: true });
    if (findRoot() !== root) drawAgain((n) => n + 1);
    return () => seen.disconnect();
  }, [root]);
  if (!root) return null;
  return createPortal(
    <BpsDialog
      title={state.title}
      description={state.message}
      width="720px"
      onClose={() => resolveConfirmAction(null)}
      actions={
        <>
          {!state.single && (
            <BpsButton tone="primary" onSelect={() => resolveConfirmAction(false)}>
              {state.refuseLabel ?? t("common.cancel")}
            </BpsButton>
          )}
          <BpsButton
            tone={state.single ? "primary" : undefined}
            onSelect={() => resolveConfirmAction(true)}
          >
            {state.confirmLabel}
          </BpsButton>
        </>
      }
    />,
    root,
  );
}
