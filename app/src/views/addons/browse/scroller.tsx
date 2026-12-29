import { useCallback, useEffect, useState, type RefObject } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";

export const calm = (): boolean =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Whether a sideways list has more before and after what is on screen, and a page further. */
export function useScroller(ref: RefObject<HTMLElement | null>, size: unknown) {
  const [ends, setEnds] = useState({ before: false, after: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const look = () => {
      const at = Math.abs(el.scrollLeft);
      const before = at > 8;
      const after = el.scrollWidth - el.clientWidth - at > 8;
      setEnds((now) => (now.before === before && now.after === after ? now : { before, after }));
    };
    look();
    el.addEventListener("scroll", look, { passive: true });
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => {
      el.removeEventListener("scroll", look);
      watch.disconnect();
    };
  }, [ref, size]);
  const go = useCallback(
    (by: 1 | -1) => {
      const el = ref.current;
      if (!el) return;
      const way = getComputedStyle(el).direction === "rtl" ? -1 : 1;
      el.scrollBy({
        left: way * by * el.clientWidth,
        behavior: calm() ? "auto" : "smooth",
      });
    },
    [ref],
  );
  return { ...ends, go };
}

export function Arrows({ before, after, go }: ReturnType<typeof useScroller>) {
  const t = useT();
  if (!before && !after) return null;
  return (
    <>
      <button
        type="button"
        className="ab-arrow"
        aria-label={t("common.previous")}
        disabled={!before}
        onClick={() => go(-1)}
      >
        <ChevronLeft className="dir-icon" aria-hidden />
      </button>
      <button
        type="button"
        className="ab-arrow"
        aria-label={t("common.next")}
        disabled={!after}
        onClick={() => go(1)}
      >
        <ChevronRight className="dir-icon" aria-hidden />
      </button>
    </>
  );
}
