import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { MacDots } from "@/chrome/hybrid-title-bar";
import { StudioWindowButtons } from "@/chrome/studio/window-buttons";
import { useHybridTitleBar } from "@/chrome/use-hybrid-title-bar";
import { useDialogFocus } from "@/components/dialog-focus";
import { useEscape } from "@/components/modal-shell";
import { prefersReducedMotion, STUDIO_DURATION, STUDIO_EASE } from "@/components/studio";
import { pushBackHandler } from "@/lib/back-intercept";
import { useT } from "@/lib/i18n";
import { osClass } from "@/lib/platform";
import { useSettings } from "@/lib/settings";
import { useWindowFullscreen } from "@/lib/use-window-fullscreen";
import { openPanel, PANEL_CLOSE } from "@/views/detail/studio/panel-motion";
import { takeOpenerRect, trackTitleOpeners } from "@/views/detail/studio/title-panel-store";
import "@/views/detail/studio/studio-detail.css";
import { movePicture, takeTile, type Tile } from "./tile-move";
import { WindowGround } from "./living";
import { BarSlot } from "./window-parts";
import "./browse.css";

/** The bar on top comes once this little of the picture, or of the head without one, is left. */
const BAR = 60;

/** By key, or for somebody who wants no movement, it only comes up. */
const FADE: KeyframeAnimationOptions = { duration: 120, easing: "ease-out" };

/**
 * The buttons of the app's own window. The menu they are part of lies under the blur, and closing
 * or shrinking Pier has to work whatever is open. With a title bar there is nothing to add: the
 * blur starts under it.
 */
function AppButtons({ bar }: { bar: boolean }) {
  const { settings } = useSettings();
  const fullscreen = useWindowFullscreen();
  if (bar || !("__TAURI_INTERNALS__" in window) || settings.useNativeTitleBar) return null;
  if (osClass() !== "macos")
    return (
      <div className="ab-app-buttons" data-app-buttons="">
        <StudioWindowButtons />
      </div>
    );
  return fullscreen ? null : (
    <div className="ab-app-dots" data-app-buttons="">
      <MacDots />
    </div>
  );
}

/**
 * An add-on's own window, in the middle of the screen with the page behind it out of focus. It
 * looks and moves like the window of a film, and the page under it stays where it was.
 */
export function AddonWindow({
  label,
  page,
  onClose,
  children,
}: {
  label: string;
  /** What is in it. When that changes the window stays and starts at its top. */
  page?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const frame = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const tile = useRef<Tile | null>(null);
  const first = useRef(page);
  /** Ends the picture that is on its way. */
  const stop = useRef<(() => void) | null>(null);
  const bar = useHybridTitleBar();
  const [past, setPast] = useState(false);
  const [icon, setIcon] = useState<HTMLElement | null>(null);
  const [main, setMain] = useState<HTMLElement | null>(null);
  const [ground, setGround] = useState<HTMLElement | null>(null);
  const slot = useMemo(() => (icon && main ? { icon, main } : null), [icon, main]);
  const shut = useRef(onClose);
  shut.current = onClose;

  useLayoutEffect(() => {
    const opener = takeOpenerRect();
    const el = frame.current;
    tile.current ??= takeTile();
    if (!el?.animate) return;
    if (prefersReducedMotion() || tile.current?.keys) {
      const fades = [el, scrim.current!].map((one) =>
        one.animate([{ opacity: 0 }, { opacity: 1 }], FADE),
      );
      return () => fades.forEach((one) => one.cancel());
    }
    const moved = tile.current && movePicture(tile.current, el, true);
    if (moved) {
      const dim = scrim.current!.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: STUDIO_DURATION.slow,
        easing: STUDIO_EASE.out,
      });
      stop.current = moved.done;
      return () => {
        moved.done();
        for (const one of [...moved.moves, dim]) one.cancel();
      };
    }
    const animations = openPanel({
      frame: el,
      body: body.current!,
      scrim: scrim.current,
      opener,
    });
    return () => animations.forEach((one) => one.cancel());
  }, []);

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    setPast(false);
    // Another add-on since: the tile it came out of shows a different picture.
    if (first.current !== page) tile.current = null;
  }, [page]);

  const scrolled = () => {
    const el = body.current!;
    const top = el.getBoundingClientRect().top;
    const first = el.querySelector(".ab-wide, .ab-top")?.getBoundingClientRect();
    const gone = !!first && first.bottom < top + BAR;
    // The small button is about to go; what had the focus there must not fall off the window.
    if (!gone && main?.contains(document.activeElement))
      el.querySelector<HTMLElement>(".ab-top-acts button")?.focus({
        preventScroll: true,
      });
    setPast(gone);
  };

  const close = useCallback((keys = false) => {
    if (leaving.current) return;
    leaving.current = true;
    const el = frame.current;
    if (!el?.animate) {
      shut.current();
      return;
    }
    const calm = keys || prefersReducedMotion();
    const timing: KeyframeAnimationOptions = calm
      ? { ...FADE, duration: 90, fill: "forwards" }
      : { duration: STUDIO_DURATION.fast, easing: STUDIO_EASE.inOut, fill: "forwards" };
    stop.current?.();
    const back = !calm && tile.current ? movePicture(tile.current, el, false) : null;
    stop.current = back?.done ?? null;
    const out =
      back?.moves[0] ?? el.animate(calm ? [{ opacity: 1 }, { opacity: 0 }] : PANEL_CLOSE, timing);
    scrim.current?.animate([{ opacity: 1 }, { opacity: 0 }], timing);
    const done = () => {
      // Taken away meanwhile, by a page that changed under it: then there is nothing to close.
      if (el.isConnected) shut.current();
    };
    out.finished.then(done, done);
  }, []);

  // Taken away in the middle of it, the tile gets its picture back.
  useEffect(() => () => stop.current?.(), []);

  useEscape(() => close(true), true, frame);
  useDialogFocus(frame);
  useEffect(
    () =>
      pushBackHandler(() => {
        // Not while a dialog of its own stands in front.
        const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
        if (dialogs[dialogs.length - 1] !== frame.current) return false;
        close();
        return true;
      }),
    [close],
  );

  return createPortal(
    <>
      <div
        ref={scrim}
        aria-hidden
        onClick={() => close()}
        data-bar={bar || undefined}
        className="studio-title-scrim ab-window-scrim fixed inset-0 z-[150]"
      />
      <AppButtons bar={bar} />
      <div
        ref={frame}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        data-bar={bar || undefined}
        data-past={past || undefined}
        data-living-host=""
        className="studio-title-panel ab-window fixed z-[151] flex flex-col overflow-hidden"
      >
        <div ref={setGround} className="ab-window-colour" aria-hidden />
        <div className="ab-window-tools">
          <div ref={setIcon} className="ab-window-icon" aria-hidden />
          <b dir="auto" aria-hidden>
            {label}
          </b>
          <div ref={setMain} className="ab-window-main" />
          <button
            type="button"
            className="ab-window-close"
            aria-label={t("common.close")}
            onClick={(event) => close(event.detail === 0)}
          >
            <X aria-hidden />
          </button>
        </div>
        <div ref={body} className="ab-window-body" onScroll={scrolled}>
          <WindowGround.Provider value={ground}>
            <BarSlot.Provider value={past ? slot : null}>{children}</BarSlot.Provider>
          </WindowGround.Provider>
        </div>
      </div>
    </>,
    document.body,
  );
}

/** Notes what is pressed, so the window can open out of it. */
export const useWindowOpeners = () => useEffect(trackTitleOpeners, []);
