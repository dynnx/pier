import { useEffect, useRef, type RefObject } from "react";

const TABBABLE =
  'a[href], button, input, select, textarea, summary, iframe, audio[controls], video[controls], [contenteditable="true"], [tabindex]';
// Drawn outside the dialog, but part of it while they are open.
const ON_TOP = "[data-popover-menu], [data-dropdown-menu]";

function tabStops(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter((el) => {
    if (el.tabIndex < 0 || el.matches(":disabled") || el.closest("[inert], [hidden]")) return false;
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

function isTopDialog(root: HTMLElement): boolean {
  const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  return dialogs[dialogs.length - 1] === root;
}

/**
 * Keeps the keyboard inside an open dialog: focus starts there, Tab goes round in it, and what
 * had focus before gets it back. A field that takes focus itself (`autoFocus`) keeps it. The
 * dialog needs `tabIndex={-1}`.
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, open = true) {
  // Read while rendering: an `autoFocus` inside has already moved focus when effects run.
  const opener = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) opener.current = document.activeElement;
  wasOpen.current = open;

  useEffect(() => {
    const root = ref.current;
    if (!open || !root) return;
    const from = opener.current;
    if (!root.contains(document.activeElement) && isTopDialog(root))
      root.focus({ preventScroll: true });

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      if (event.altKey || event.ctrlKey || event.metaKey || !isTopDialog(root)) return;
      const active = document.activeElement;
      if (active?.closest(ON_TOP)) return;
      const stops = tabStops(root);
      const first = stops[0];
      const last = stops[stops.length - 1];
      const inside = active !== root && root.contains(active);
      if (inside && active !== (event.shiftKey ? first : last)) return;
      event.preventDefault();
      ((event.shiftKey ? last : first) ?? root).focus();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // Still on the page: only the effect ran again, the dialog did not close.
      if (root.isConnected || !(from instanceof HTMLElement) || !from.isConnected) return;
      const active = document.activeElement;
      if (!active || active === document.body) from.focus({ preventScroll: true });
    };
  }, [ref, open]);
}
