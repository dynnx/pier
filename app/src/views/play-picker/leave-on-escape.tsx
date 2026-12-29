import { useEffect, useRef } from "react";
import { isTypingTarget } from "@/lib/hotkeys";

const OVER =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [data-popover-menu], [data-harbor-context-layer], [data-harbor-image-viewer]';

/** Escape in the source list: closes its open menu, or goes back as its Back button does. */
export function LeaveOnEscape({
  onLeave,
  overPage = false,
}: {
  onLeave: () => void;
  /** The list lies over a page with a player, whose own panels are under it. */
  overPage?: boolean;
}) {
  const leaveRef = useRef(onLeave);
  useEffect(() => {
    leaveRef.current = onLeave;
  });
  useEffect(() => {
    // Looked at before anyone else hears the key: a window that closes on it is gone after that.
    let covered = false;
    const before = () => {
      const page = overPage ? document.querySelector("[data-source-page]") : null;
      covered = [...document.querySelectorAll(OVER)].some(
        (el) => !page || !!(page.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING),
      );
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || event.defaultPrevented) return;
      if (covered || isTypingTarget(event)) return;
      event.preventDefault();
      const menu = document.querySelector<HTMLElement>("[data-menu-closer]");
      if (menu) menu.click();
      else leaveRef.current();
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [overPage]);
  return null;
}
