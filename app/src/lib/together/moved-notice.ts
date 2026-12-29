import { emitListToast } from "@/components/lists/list-toast";
import { t } from "@/lib/i18n";

let waiting: (() => void) | null = null;

/**
 * Says that the room went to another tab of this browser. This tab is usually in the background at
 * that moment, so the words wait until somebody looks at it again.
 */
export function showRoomMoved(): void {
  const show = () => emitListToast(t("This room is now open in another tab."));
  forgetRoomMoved();
  if (!document.hidden) {
    show();
    return;
  }
  const onLook = () => {
    if (document.hidden) return;
    forgetRoomMoved();
    show();
  };
  waiting = () => document.removeEventListener("visibilitychange", onLook);
  document.addEventListener("visibilitychange", onLook);
}

/** Drops words that still wait, such as when this tab is in a room again. */
export function forgetRoomMoved(): void {
  waiting?.();
  waiting = null;
}
