import { useEffect, useRef } from "react";

/**
 * Tells the player whether a menu is open, so its controls stay up. A menu that goes away while it
 * is open (another look, a narrow window, a control taken off) says that it is closed.
 */
export function useMenuReport(open: boolean, report?: (open: boolean) => void): void {
  const last = useRef({ open, report });
  last.current = { open, report };
  useEffect(() => {
    report?.(open);
  }, [open, report]);
  useEffect(
    () => () => {
      if (last.current.open) last.current.report?.(false);
    },
    [],
  );
}
