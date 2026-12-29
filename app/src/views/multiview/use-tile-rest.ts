import { useEffect, useState, type RefObject } from "react";

const QUIET_MS = 3000;

/** The keyboard is on something of the tile. A button that was only clicked doesn't count. */
function keyboardIn(tile: HTMLElement | null): boolean {
  try {
    return !!tile?.querySelector("[data-tile-controls] :focus-visible");
  } catch {
    return false;
  }
}

/**
 * True when the controls over a tile may go: nothing was moved over it, touched or pressed for a
 * while. Never while `hold` is true.
 */
export function useTileRest(
  tile: RefObject<HTMLElement | null>,
  on: boolean,
  hold: boolean,
): boolean {
  const [rest, setRest] = useState(false);
  useEffect(() => {
    setRest(false);
    if (!on || hold) return;
    let timer = 0;
    const wake = () => {
      setRest(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => (keyboardIn(tile.current) ? wake() : setRest(true)), QUIET_MS);
    };
    const inside = (event: Event) =>
      event.target instanceof Node && !!tile.current?.contains(event.target);
    let x = NaN;
    let y = NaN;
    const onMove = (event: MouseEvent) => {
      // A browser also reports a move when only the page under a still mouse changed.
      if (!inside(event) || (event.screenX === x && event.screenY === y)) return;
      x = event.screenX;
      y = event.screenY;
      wake();
    };
    const onTouch = (event: Event) => {
      if (inside(event)) wake();
    };
    wake();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerdown", onTouch);
    window.addEventListener("wheel", onTouch, { passive: true });
    window.addEventListener("keydown", wake, true);
    window.addEventListener("focusin", onTouch);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onTouch);
      window.removeEventListener("wheel", onTouch);
      window.removeEventListener("keydown", wake, true);
      window.removeEventListener("focusin", onTouch);
    };
  }, [tile, on, hold]);
  return rest;
}
