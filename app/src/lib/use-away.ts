import { useEffect, useState } from "react";

const QUIET_MS = 3000;

/** True when nothing was moved, touched or pressed for a while. Never while `on` is false. */
export function useAway(on: boolean): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    setAway(false);
    if (!on) return;
    let timer = window.setTimeout(() => setAway(true), QUIET_MS);
    const wake = () => {
      setAway(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAway(true), QUIET_MS);
    };
    let x = NaN;
    let y = NaN;
    // A browser also reports a move when only the page under a still mouse changed.
    const onMove = (event: MouseEvent) => {
      if (event.screenX === x && event.screenY === y) return;
      x = event.screenX;
      y = event.screenY;
      wake();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerdown", wake);
    window.addEventListener("wheel", wake, { passive: true });
    window.addEventListener("keydown", wake, true);
    window.addEventListener("focusin", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("wheel", wake);
      window.removeEventListener("keydown", wake, true);
      window.removeEventListener("focusin", wake);
    };
  }, [on]);
  return away;
}
