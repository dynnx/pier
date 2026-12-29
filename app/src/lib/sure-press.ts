import { useEffect, useState } from "react";

// A held key clicks again and again, and not every remote says that it is a repeat. So a press
// lasts until the key is let go.
let press = 0;
let down = false;
const isPress = (event: KeyboardEvent) => event.key === "Enter" || event.key === " ";

// From the start, to know of a press before the page that it clicks something on.
if (typeof window !== "undefined") {
  window.addEventListener(
    "keydown",
    (event) => {
      if (!isPress(event)) return;
      if (!down && !event.repeat) press++;
      down = true;
    },
    true,
  );
  window.addEventListener("keyup", (event) => void (isPress(event) && (down = false)), true);
  // Let go in another window. If it is still held, what comes now says that it is a repeat.
  window.addEventListener("blur", () => void (down = false));
}

/** A controller's button only says that it was pressed. */
export const endPress = () => void (down = false);

/** The key press that is going on, or null for a mouse, a finger or a screen reader. */
const heldPress = () => (down ? press : null);

/** Asks for a second press within four seconds, before something can't be undone. */
export function useSurePress(): {
  asked: string | null;
  confirm: (id: string) => boolean;
  forget: () => void;
} {
  const [sure, setSure] = useState<{ id: string; press: number | null } | null>(null);
  useEffect(() => {
    if (!sure) return;
    const timer = window.setTimeout(() => setSure(null), 4000);
    return () => window.clearTimeout(timer);
  }, [sure]);
  return {
    asked: sure?.id ?? null,
    confirm: (id) => {
      const now = heldPress();
      if (sure?.id !== id) setSure({ id, press: now });
      else if (now === null || now !== sure.press) {
        setSure(null);
        return true;
      }
      return false;
    },
    forget: () => setSure(null),
  };
}
