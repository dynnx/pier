import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { onMenuItem } from "@/components/studio/menu-keys";
import { pushBackHandler } from "@/lib/back-intercept";

const GAP = 6;
const EDGE = 8;
const MIN_HEIGHT = 120;

/** The anchor is the button itself, or a plain wrapper around it that cannot take focus. */
function focusAnchor(anchor: HTMLElement | null) {
  const button = anchor?.matches("button, a[href], input, [tabindex]")
    ? anchor
    : anchor?.querySelector<HTMLElement>("button, a[href], input, [tabindex]");
  (button ?? anchor)?.focus({ preventScroll: true });
}

export function AnchoredMenu({
  anchorRef,
  open,
  onClose,
  width,
  fitContent = false,
  align = "start",
  position,
  backdrop = true,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  width?: number;
  fitContent?: boolean;
  align?: "start" | "center";
  position?: { x: number; y: number } | null;
  backdrop?: boolean;
  children: ReactNode;
}) {
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    up: boolean;
    /** Over its button it hangs from the bottom, so a list that gets shorter stays with it. */
    bottom?: number;
    origin?: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const heldFocus = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;

  // Escape and Back reach the app's own key handler first. Being on its list lets this menu close
  // before the page or dialog under it reacts.
  useEffect(() => {
    if (!open) return;
    return pushBackHandler(() => {
      const hadFocus = menuRef.current?.contains(document.activeElement);
      close.current();
      if (hadFocus) focusAnchor(anchorRef.current);
      return true;
    });
  }, [open, anchorRef]);

  // Picking an item removes the focused button; the place on the page goes back to the anchor.
  useEffect(() => {
    if (!open) return;
    return () => {
      const inside = heldFocus.current;
      heldFocus.current = false;
      if (inside && (!document.activeElement || document.activeElement === document.body))
        focusAnchor(anchorRef.current);
    };
  }, [open, anchorRef]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const r = position
        ? { left: position.x, top: position.y, right: position.x, bottom: position.y, width: 0 }
        : anchorRef.current?.getBoundingClientRect();
      if (!r) return;
      const maxWidth = Math.max(0, window.innerWidth - EDGE * 2);
      // offsetWidth: layout width, so the opening scale animation cannot shrink it.
      const naturalWidth = menuRef.current?.offsetWidth ?? 0;
      const w = Math.min(
        maxWidth,
        fitContent ? Math.max(naturalWidth, width ?? 0) : Math.max(r.width, width ?? 0),
      );
      const rtl =
        !position && !!anchorRef.current && getComputedStyle(anchorRef.current).direction === "rtl";
      const startLeft = rtl ? r.right - w : r.left;
      const anchorLeft = !position && align === "center" ? r.left + (r.width - w) / 2 : startLeft;
      const left = Math.max(EDGE, Math.min(anchorLeft, window.innerWidth - w - EDGE));
      const menuH = menuRef.current?.offsetHeight ?? 0;
      if (position) {
        const maxHeight = Math.max(0, window.innerHeight - EDGE * 2);
        const top = Math.max(
          EDGE,
          Math.min(position.y, window.innerHeight - Math.min(menuH, maxHeight) - EDGE),
        );
        setPos({ top, left, width: w, maxHeight, up: false });
        return;
      }
      const above = r.top - GAP - EDGE;
      const below = window.innerHeight - r.bottom - GAP - EDGE;
      const up = menuH > below && above > below;
      const maxHeight = Math.max(MIN_HEIGHT, up ? above : below);
      const top = up ? Math.max(EDGE, r.top - GAP - Math.min(menuH, maxHeight)) : r.bottom + GAP;
      const bottom = up ? window.innerHeight - r.top + GAP : undefined;
      const origin = Math.round(Math.max(0, Math.min(w, r.left + r.width / 2 - left)));
      setPos({ top, left, width: w, maxHeight, up, bottom, origin });
    };
    place();
    let raf: number | null = requestAnimationFrame(() => {
      raf = null;
      place();
    });
    // A content-width menu must follow its own content: labels that arrive
    // later, or a scrollbar, would otherwise leave the longest item clipped.
    const follow = () => {
      if (!fitContent || raf != null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        place();
      });
    };
    const observer = fitContent && menuRef.current ? new ResizeObserver(follow) : null;
    if (observer) observer.observe(menuRef.current!);
    const onScroll = () => {
      if (position) {
        onClose();
        return;
      }
      if (raf != null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        place();
      });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && !anchorRef.current?.contains(target) && !menuRef.current?.contains(target))
        onClose();
    };
    if (!backdrop) document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("keydown", onKey);
    return () => {
      if (raf != null) cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, [open, anchorRef, width, fitContent, align, position?.x, position?.y, onClose, backdrop]);

  if (!open) return null;

  return createPortal(
    <>
      {backdrop && <div className="fixed inset-0 z-[300]" onMouseDown={onClose} />}
      <div
        ref={menuRef}
        data-popover-menu
        onFocus={() => {
          heldFocus.current = true;
        }}
        onKeyDown={(e) => {
          // Tab leaves a menu, back to its button. In a popover's form it goes on to the next field.
          if (e.key !== "Tab" || !onMenuItem(e.currentTarget)) return;
          e.preventDefault();
          onClose();
          focusAnchor(anchorRef.current);
        }}
        data-anchored-up={pos?.up || undefined}
        className={`fixed z-[310] flex flex-col ${fitContent ? "overflow-y-auto" : ""}`}
        style={{
          // Where the button is, so the menu can grow out of it.
          ["--menu-origin" as string]:
            pos?.origin === undefined ? undefined : `${pos.origin}px ${pos.up ? "bottom" : "top"}`,
          top: pos?.bottom === undefined ? (pos?.top ?? 0) : undefined,
          bottom: pos?.bottom,
          left: pos?.left ?? 0,
          width: fitContent ? "max-content" : pos?.width,
          maxWidth: fitContent ? `calc(100vw - ${EDGE * 2}px)` : undefined,
          maxHeight: pos?.maxHeight,
          visibility: pos ? undefined : "hidden",
        }}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}
