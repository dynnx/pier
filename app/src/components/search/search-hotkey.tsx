import { useEffect } from "react";
import { findHotkeyMatch, shouldHandleGlobalKeyboardEvent } from "@/lib/hotkeys";
import { useActiveKid } from "@/lib/profiles";
import { useSearchActions } from "@/lib/search-context";
import { useSettings } from "@/lib/settings";

export function SearchHotkey() {
  const { setOpen } = useSearchActions();
  const { settings } = useSettings();
  const hotkeys = settings.hotkeys;
  // Search knows no ratings, and a kid's profile has no button for it.
  const kid = useActiveKid() !== null;
  useEffect(() => {
    if (kid) return;
    const onKey = (e: KeyboardEvent) => {
      if (!shouldHandleGlobalKeyboardEvent(e)) return;
      if (findHotkeyMatch(e, hotkeys ?? {}, "Global") !== "globalSearchFocus") return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hotkeys, kid, setOpen]);
  return null;
}
