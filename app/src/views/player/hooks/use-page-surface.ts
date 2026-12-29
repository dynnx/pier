import { useLayoutEffect, type RefObject } from "react";
import { cutPageHole } from "@/lib/player/page-hole";

/** How many frames without a move end the following after a scroll or an animation. */
const STILL = 12;

/**
 * The player in a title's page: opens the page above the native video, and keeps the hole and the
 * video on the stage while the page scrolls or grows.
 */
export function usePageSurface(active: boolean, mount: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    if (!active) return;
    let hole: ReturnType<typeof cutPageHole> | null = null;
    let stage: HTMLElement | null = null;
    let last = "";
    let frame = 0;
    let still = 0;
    const parents = new MutationObserver(() => open(true));
    const place = () => {
      const box = stage?.getBoundingClientRect();
      const now = box ? `${box.left},${box.top},${box.width},${box.height}` : "";
      // The window can also get bigger around a stage that stays where it is.
      hole?.place();
      if (now === last) return false;
      last = now;
      window.dispatchEvent(new Event("harbor:mpv-refresh-geom"));
      return true;
    };
    const follow = () => {
      still = 0;
      if (frame) return;
      const step = () => {
        still = place() ? 0 : still + 1;
        frame = still < STILL ? requestAnimationFrame(step) : 0;
      };
      frame = requestAnimationFrame(step);
    };
    const shut = () => {
      parents.disconnect();
      hole?.close();
      hole = null;
    };
    const open = (again = false) => {
      const next = mount.current?.closest<HTMLElement>("[data-player-stage]") ?? null;
      if (next === stage && !again) return;
      shut();
      stage = next;
      last = "";
      if (!stage) return;
      hole = cutPageHole(stage);
      const root = document.documentElement;
      for (let el = stage.parentElement; el && el !== root; el = el.parentElement)
        parents.observe(el, { childList: true, attributes: true, attributeFilter: ["class"] });
      parents.observe(root, { attributes: true, attributeFilter: ["class", "data-living-color", "data-theme-preset", "data-theme-mode"] });
      follow();
    };
    const moved = () => {
      open();
      follow();
    };
    open();
    // The player is moved into the page a moment after this ran, which is told the same way.
    const told = () => open();
    const events = ["scroll", "resize", "transitionrun", "animationstart", "wheel"] as const;
    for (const name of events) window.addEventListener(name, moved, { capture: true, passive: true });
    window.addEventListener("harbor:mpv-refresh-geom", told);
    // Something above the video can arrive late and push it down.
    const slow = window.setInterval(() => place() && follow(), 400);
    return () => {
      window.clearInterval(slow);
      if (frame) cancelAnimationFrame(frame);
      for (const name of events) window.removeEventListener(name, moved, { capture: true });
      window.removeEventListener("harbor:mpv-refresh-geom", told);
      shut();
    };
  }, [active, mount]);
}
