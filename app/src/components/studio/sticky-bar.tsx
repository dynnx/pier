import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { isStuck } from "@/lib/stuck";

/** Marks a bar with `data-stuck` while the page slides under it. */
export function useStuck(bar: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const node = bar.current;
    const scroller = node?.closest("main");
    if (!node || !scroller) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      node.toggleAttribute(
        "data-stuck",
        isStuck({
          top: node.getBoundingClientRect().top,
          scrolled: scroller.scrollTop,
          scrollerTop: scroller.getBoundingClientRect().top,
          stop: parseFloat(getComputedStyle(node).top) || 0,
          padding: parseFloat(getComputedStyle(scroller).paddingTop) || 0,
        }),
      );
    };
    const soon = () => {
      frame ||= requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", soon, { passive: true });
    // Its size also changes when the window does, or when a hidden page comes back.
    const resized = new ResizeObserver(soon);
    resized.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", soon);
      resized.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [bar]);
}

/**
 * The tabs that stay in view while a page scrolls. It carries `data-stuck` while the page slides
 * under it; on a page that lets its background through it is see-through until then (studio.css).
 */
export function StickyBar({
  ref,
  className,
  children,
}: {
  ref?: RefObject<HTMLDivElement | null>;
  className: string;
  children: ReactNode;
}) {
  const own = useRef<HTMLDivElement>(null);
  const bar = ref ?? own;
  useStuck(bar);
  return (
    <div ref={bar} className={`studio-sticky-bar ${className}`}>
      {children}
    </div>
  );
}
