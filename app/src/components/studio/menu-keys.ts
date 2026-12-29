const ITEMS = '[role^="menuitem"]:not(:disabled):not([aria-disabled="true"])';

type Key = { key: string; preventDefault: () => void; stopPropagation: () => void };

/** Where a key takes the focus in a menu of `count` items; null when it is not a menu key. */
export function menuStep(key: string, at: number, count: number): number | null {
  if (count === 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return at < 0 ? 0 : (at + 1) % count;
  if (key === "ArrowUp") return at < 0 ? count - 1 : (at - 1 + count) % count;
  return null;
}

/** Whether the focus is on an item of a menu, rather than on a field or button in a popover. */
export function onMenuItem(menu: HTMLElement): boolean {
  const active = document.activeElement;
  return !!active && menu.contains(active) && active.matches('[role^="menuitem"]');
}

/** Up or Down while the menu on top is open but the focus is still outside it, as after a click. */
export function stepIntoMenu(menu: HTMLElement | undefined, dir: string): boolean {
  if (!menu || (dir !== "up" && dir !== "down") || menu.contains(document.activeElement))
    return false;
  const items = [...menu.querySelectorAll<HTMLElement>(ITEMS)];
  const next = menuStep(dir === "up" ? "ArrowUp" : "ArrowDown", -1, items.length);
  if (next === null) return false;
  items[next].focus();
  return true;
}

/** Up, Down, Home and End inside a menu. Fields and forms in a popover keep their own keys. */
export function onMenuKey(menu: HTMLElement, event: Key): void {
  const items = [...menu.querySelectorAll<HTMLElement>(ITEMS)];
  const active = document.activeElement;
  const at = items.indexOf(active as HTMLElement);
  if (at < 0 && active !== menu) return;
  const next = menuStep(event.key, at, items.length);
  if (next === null) return;
  event.preventDefault();
  event.stopPropagation();
  items[next].focus();
}

/** The item to go to in a menu that was opened from the keyboard: the chosen one, else the first. */
function entryOf(menu: HTMLElement): HTMLElement | undefined {
  const active = document.activeElement;
  if (menu.contains(active) || !active?.matches("button:focus-visible, a:focus-visible")) return;
  const items = [...menu.querySelectorAll<HTMLElement>(ITEMS)];
  return items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0];
}

/**
 * Goes into the menu once its item can take focus. That is the first frame, or a few later with
 * reduced motion, where a very short transition still holds the menu hidden, and an item in a list
 * inside it for a frame longer. Returns the way to stop.
 */
export function enterMenuWhenShown(menu: HTMLElement, tries = 10): () => void {
  let frame = requestAnimationFrame(function enter() {
    const item = entryOf(menu);
    if (!item) return;
    if (getComputedStyle(item).visibility !== "hidden") return item.focus();
    if (--tries > 0) frame = requestAnimationFrame(enter);
  });
  return () => cancelAnimationFrame(frame);
}
