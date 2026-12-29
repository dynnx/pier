import { useCallback, useEffect, useRef } from "react";
import type { PlayerSrc } from "@/lib/view";
import { windowIsSmall } from "@/lib/window-fullscreen-loan";

/**
 * An episode that has a place in its page goes between that place and the whole screen. App makes the
 * window full screen for a video over everything and gives it back once the video is in the page.
 * Without such a place (the start) nothing here does anything.
 */
export function useTwoPlaces({
  src,
  replacePlayerSrc,
  slot,
  fullscreen,
  small,
}: {
  src: PlayerSrc;
  replacePlayerSrc: (src: PlayerSrc) => void;
  /** The place in the page; none unless episodes play there and the page is open. */
  slot: HTMLElement | null;
  fullscreen: boolean;
  /** The window is the small picture-in-picture one. */
  small: boolean;
}) {
  const inPage = src.pageDocked === true;
  const srcRef = useRef(src);
  srcRef.current = src;
  const put = useCallback(
    (pageDocked: boolean) => replacePlayerSrc({ ...srcRef.current, pageDocked }),
    [replacePlayerSrc],
  );
  const hasPlace = src.pageDocked === false && !!slot && !src.pipDocked;
  const back = useCallback(() => put(true), [put]);
  const toPage = hasPlace && !small ? back : undefined;

  const changePlace = useCallback((): boolean => {
    if (inPage) put(false);
    else if (toPage) toPage();
    else return false;
    return true;
  }, [inPage, put, toPage]);

  // However the whole screen ends, there is nothing between it and the page.
  const wasWhole = useRef(false);
  useEffect(() => {
    if (!hasPlace || windowIsSmall()) wasWhole.current = false;
    else if (fullscreen) wasWhole.current = true;
    else if (wasWhole.current) {
      wasWhole.current = false;
      back();
    }
  }, [hasPlace, fullscreen, back]);

  // The small window is only the video, so the page steps aside for it and has it again afterwards.
  const fromPage = useRef(false);
  useEffect(() => {
    if (small && inPage) {
      fromPage.current = true;
      put(false);
    } else if (!small && fromPage.current) {
      if (inPage) fromPage.current = false;
      else if (hasPlace) {
        fromPage.current = false;
        back();
      }
    }
  }, [small, inPage, hasPlace, put, back]);

  return { toPage, changePlace };
}
