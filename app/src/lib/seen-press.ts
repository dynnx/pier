import { useRef, type MouseEvent, type PointerEvent } from "react";

const SEEN = 0.5;

/** How much of an element shows, with what its parents hide of it. */
function shown(el: Element): number {
  let share = 1;
  for (let at: Element | null = el, up = 0; at && up < 6; at = at.parentElement, up++) {
    const opacity = parseFloat(at.ownerDocument.defaultView?.getComputedStyle(at).opacity ?? "");
    if (Number.isFinite(opacity)) share *= opacity;
  }
  return share;
}

/**
 * For a button that lies on another one and only shows itself under the pointer. A press that comes
 * before it is there to be seen, such as a finger's, is meant for what lies below it.
 */
export function useSeenPress(
  own: (event: MouseEvent) => void,
  below: (event: MouseEvent) => void,
) {
  const unseen = useRef(false);
  return {
    onPointerDown: (event: PointerEvent) => {
      unseen.current = shown(event.currentTarget) < SEEN;
    },
    onClick: (event: MouseEvent) => {
      // Without a pointer (a key or a screen reader) there is no press to weigh.
      const missed = event.detail > 0 && unseen.current;
      unseen.current = false;
      (missed ? below : own)(event);
    },
  };
}
