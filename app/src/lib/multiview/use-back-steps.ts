import { useEffect, useRef } from "react";
import { consumeBack, pushBackHandler } from "@/lib/back-intercept";

/** A pop-up of another part of the app. Escape belongs to it first. */
const otherPopupOpen = () =>
  [...document.querySelectorAll('[aria-modal="true"], [data-tv-focus-scope]')].some(
    (one) =>
      one.getClientRects().length > 0 &&
      !one.closest("[inert], [data-layer-inactive], [data-channel-picker]"),
  );

/**
 * Escape, a controller's B and the mouse's back button leave one layer of Multiview at a time.
 * `step` does it and says whether there was something to leave; the channel window and its lists
 * put their own steps on top.
 */
export function useBackSteps(open: boolean, step: () => boolean): void {
  const latest = useRef(step);
  latest.current = step;

  useEffect(() => {
    if (!open) return;
    let popup = false;
    const before = (event: KeyboardEvent) => {
      if (event.key === "Escape") popup = otherPopupOpen();
    };
    // Only heard when controller keys are off: with them on, Escape already went to the steps.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || event.defaultPrevented || popup) return;
      if (consumeBack()) event.preventDefault();
    };
    const onMouseBack = (event: Event) => {
      if (event.defaultPrevented || otherPopupOpen() || !consumeBack()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const drop = pushBackHandler(() => !otherPopupOpen() && latest.current());
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("harbor:local-back", onMouseBack, true);
    return () => {
      drop();
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("harbor:local-back", onMouseBack, true);
    };
  }, [open]);
}
