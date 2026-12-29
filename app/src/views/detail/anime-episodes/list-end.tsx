import { useEffect, useRef, type RefObject } from "react";

/**
 * The end of a list that is drawn bit by bit: asks for more when it comes near. It watches itself
 * from the moment it is there, so a list that was away (shown as numbers, another source) and
 * comes back goes on growing.
 */
export function ListEnd({
  root,
  margin,
  count,
  onNear,
}: {
  root: RefObject<HTMLElement | null>;
  margin: string;
  /** How many are drawn. Each batch is looked at anew: a short one may leave the end in view. */
  count: number;
  onNear: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const near = useRef(onNear);
  near.current = onNear;
  useEffect(() => {
    if (!end.current) return;
    const io = new IntersectionObserver(
      (seen) => {
        if (seen.some((e) => e.isIntersecting)) near.current();
      },
      { root: root.current ?? null, rootMargin: margin },
    );
    io.observe(end.current);
    return () => io.disconnect();
  }, [root, margin, count]);
  return <div ref={end} data-list-end aria-hidden className="h-px w-full" />;
}
