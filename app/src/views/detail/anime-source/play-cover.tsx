import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBackSteps } from "@/lib/multiview/use-back-steps";
import { useFilmFullscreen } from "@/lib/window-fullscreen-loan";

/**
 * What is there from the press on Play until the video: the loading picture, over everything and in
 * full screen, as the player after it. The page under it stays as it was and is there again after
 * Back.
 */
export function PlayCover({ onLeave, children }: { onLeave: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useFilmFullscreen(true);
  useBackSteps(true, () => {
    onLeave();
    return true;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => {
      // Given up: the page goes on from the button that was pressed.
      if (document.activeElement === document.body && before?.isConnected)
        before.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div
      ref={box}
      data-play-cover=""
      tabIndex={-1}
      className="fixed inset-0 z-[120] overflow-hidden bg-black outline-none"
    >
      {children}
    </div>,
    document.body,
  );
}
