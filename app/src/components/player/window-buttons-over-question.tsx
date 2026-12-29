import { useSyncExternalStore } from "react";
import { useT } from "@/lib/i18n";
import { getLeaveConfirm, subscribeLeaveConfirm } from "@/lib/player/leave-confirm";
import { WindowControlButtons } from "./transport/window-control-buttons";

/**
 * A question of the player covers the whole window, its own buttons too, so a press on the X only
 * reached the question. These lie over it, and the window can always be closed.
 */
export function WindowButtonsOverQuestion({ open }: { open: boolean }) {
  const t = useT();
  const asked = useSyncExternalStore(subscribeLeaveConfirm, getLeaveConfirm).open;
  if (!open && !asked) return null;
  return (
    <div
      className="absolute end-2 top-1 z-[140]"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <WindowControlButtons t={t} />
    </div>
  );
}
