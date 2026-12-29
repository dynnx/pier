import { useEffect, useRef, type RefObject } from "react";
import { isBigPictureActive, useBigPicture } from "@/lib/big-picture";

const CELL = "data-window-cell";
const RING = "data-window-ring";

type Options = {
  /** Back on the remote. Without it Back does nothing here, and nothing behind it either. */
  onBack?: () => void;
  /** A key that is not for the ring, such as a digit. True when it was used. */
  onType?: (key: string) => boolean;
  /** Which of two open windows lies above the other one. */
  level?: number;
};
type BigWindow = { root: () => HTMLElement | null; options: () => Options };

const windows: BigWindow[] = [];
/** A key still held from a window that closed on it, which must not go on in the page behind. */
let held: string | null = null;

function topWindow(): BigWindow | null {
  let top: BigWindow | null = null;
  for (const one of windows)
    if (!top || (one.options().level ?? 0) >= (top.options().level ?? 0)) top = one;
  return top;
}

export function bigPictureWindowOpen(): boolean {
  return isBigPictureActive() && windows.length > 0;
}

type Cell = { el: HTMLElement; row: number; col: number };

function cellsOf(root: HTMLElement): Cell[] {
  return [...root.querySelectorAll<HTMLElement>(`[${CELL}]:not([disabled])`)].map((el) => {
    const [row, col] = el.getAttribute(CELL)!.split(",").map(Number);
    return { el, row, col };
  });
}

function ring(root: HTMLElement, el: HTMLElement | undefined): void {
  if (!el) return;
  for (const old of root.querySelectorAll(`[${RING}]`)) old.removeAttribute(RING);
  el.setAttribute(RING, "");
  el.focus({ preventScroll: true });
}

function start(root: HTMLElement): void {
  const cells = cellsOf(root);
  ring(root, (cells.find((cell) => cell.el.hasAttribute("data-window-start")) ?? cells[0])?.el);
}

function step(root: HTMLElement, dir: string): void {
  const now = root.querySelector<HTMLElement>(`[${RING}]`);
  if (!now) return start(root);
  const [row, col] = now.getAttribute(CELL)!.split(",").map(Number);
  const upright = dir === "ArrowUp" || dir === "ArrowDown";
  const rtl = !upright && getComputedStyle(now.parentElement ?? now).direction === "rtl";
  const sign = (dir === "ArrowDown" || dir === "ArrowRight" ? 1 : -1) * (rtl ? -1 : 1);
  const far = (cell: Cell) =>
    upright ? (cell.row - row) * sign * 100 + Math.abs(cell.col - col) : (cell.col - col) * sign;
  const ahead = cellsOf(root)
    .filter((cell) => (upright ? (cell.row - row) * sign > 0 : cell.row === row && far(cell) > 0))
    .sort((a, b) => far(a) - far(b));
  ring(root, ahead[0]?.el);
}

function onKeyDown(e: KeyboardEvent): void {
  const top = isBigPictureActive() ? topWindow() : null;
  if (!top) {
    if (held === e.key && e.repeat) {
      e.preventDefault();
      e.stopImmediatePropagation();
    } else held = null;
    return;
  }
  // Ahead of every other listener: the page behind must not hear a single key.
  e.stopImmediatePropagation();
  const root = top.root();
  if (!root || e.metaKey || e.ctrlKey || e.altKey) return;
  const { onBack, onType } = top.options();
  if (e.key.startsWith("Arrow")) {
    e.preventDefault();
    step(root, e.key);
    return;
  }
  if (!e.repeat) held = e.key;
  if (e.key === " " && onType?.(" ")) {
    e.preventDefault();
    return;
  }
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    if (!e.repeat) root.querySelector<HTMLElement>(`[${RING}]:not([disabled])`)?.click();
    return;
  }
  if (onType?.(e.key)) {
    e.preventDefault();
    return;
  }
  if (e.key === "Escape" || e.key === "Backspace") {
    e.preventDefault();
    if (!e.repeat) onBack?.();
    return;
  }
  if (e.key === "Tab") e.preventDefault();
}

function onKeyUp(e: KeyboardEvent): void {
  if (held === e.key) held = null;
  if (isBigPictureActive() && topWindow()) e.stopImmediatePropagation();
}

// Here, and not when a window opens: a listener added first is heard first.
if (typeof window !== "undefined") {
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
}

/**
 * Lets a remote work a window that is not one of Big Picture's own. Its buttons say where they are
 * with `data-window-cell="row,column"`, and its outermost part needs `data-bp-overlay`, which keeps
 * Big Picture's own ring still. Outside Big Picture nothing changes.
 */
export function useBigPictureWindow(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  options: Options,
): boolean {
  const active = useBigPicture().active;
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    if (!open) return;
    const one: BigWindow = { root: () => ref.current, options: () => latest.current };
    windows.push(one);
    return () => {
      windows.splice(windows.indexOf(one), 1);
    };
  }, [open, ref]);
  useEffect(() => {
    if (open && active && ref.current) start(ref.current);
  }, [open, active, ref]);
  return active;
}

/** The look of the ring, for a window that has no style of its own for it. */
export const WINDOW_RING_CSS = `[${RING}] { outline: 4px solid #fff !important; outline-offset: 3px !important; }`;
