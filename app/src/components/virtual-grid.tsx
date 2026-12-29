import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { registerAnchorFinder } from "@/lib/scroll-anchor";
import { observeWithin } from "@/lib/visibility";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

/**
 * Multi-column CSS-grid style virtualizer for large poster grids.
 * Only mounts visible rows (+ overscan) for smooth scroll on big catalogs.
 */
export function VirtualGrid<T>({
  items,
  scrollRef,
  estimateRowHeight = 280,
  minColumnWidth = 150,
  gapX = 16,
  gapY = 32,
  overscan = 3,
  paused = false,
  renderItem,
  className = "",
  getKey,
  anchorName,
}: {
  items: T[];
  scrollRef: RefObject<HTMLElement | null>;
  estimateRowHeight?: number;
  minColumnWidth?: number;
  gapX?: number;
  gapY?: number;
  overscan?: number;
  /** Skip scroll measurement while the grid is hidden but kept mounted. */
  paused?: boolean;
  renderItem: (item: T, index: number) => ReactNode;
  className?: string;
  getKey?: (item: T, index: number) => string | number;
  /** Lets the page come back to the same card. Unlike that of any other grid on the page; needs getKey. */
  anchorName?: string;
}) {
  "use no memo";

  const containerRef = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(1);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = containerRef.current;
    const scroller = scrollRef.current;
    if (!el || !scroller || paused) return;
    return observeWithin(el, "1200px 0px", (entry) => setNear(entry.isIntersecting), scroller);
  }, [scrollRef, paused]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w <= 0) return;
      const next = Math.max(1, Math.floor((w + gapX) / (minColumnWidth + gapX)));
      setCols(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [gapX, minColumnWidth]);

  // A grid rarely starts at the top of its scroller: a page can stack one per date group,
  // and all of them share the one scroll element. Without its own distance from the top,
  // a grid reads the raw scrollTop as its own and renders rows nowhere near the viewport.
  const [scrollMargin, setScrollMargin] = useState(0);
  const readMargin = useCallback(() => {
    if (paused) return;
    const el = containerRef.current;
    const scroller = scrollRef.current;
    if (!el || !scroller) return;
    const offset =
      el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    setScrollMargin((previous) => (Math.abs(previous - offset) > 0.5 ? offset : previous));
  }, [scrollRef, paused]);

  const rowCount = Math.max(1, Math.ceil(items.length / cols));
  const rowVirtualizer = useVirtualizer({
    enabled: !paused,
    // Several date groups share one scroller. Flushing each grid synchronously
    // from its scroll listener interleaves React commits with layout reads.
    useFlushSync: false,
    count: items.length === 0 ? 0 : rowCount,
    // Each date group has its own virtualizer. A scroller outside a group's bounds
    // still selects its first/last row plus overscan; do not mount those distant cards.
    rangeExtractor: near && !paused ? defaultRangeExtractor : () => [],
    getScrollElement: () => scrollRef.current,
    scrollMargin,
    estimateSize: () => estimateRowHeight + gapY,
    // Each virtual item contains exactly one CSS-grid row, so `rowGap` would
    // not create spacing between virtual rows. Include the gap in measurement
    // as well as the estimate, otherwise measured rows stack flush together.
    measureElement: (element, entry, grid) => {
      const height = entry?.borderBoxSize?.[0]?.blockSize ?? element.getBoundingClientRect().height;
      // A page that is put away reports no height for its rows. Taking that for their size would
      // make the list shorter, and coming back would land further down.
      if (height === 0 && element.getClientRects().length === 0) {
        const known = grid.measurementsCache[Number(element.getAttribute("data-index"))];
        if (known) return known.size;
      }
      return height + gapY;
    },
    overscan,
  });

  const totalSize = rowVirtualizer.getTotalSize();
  useLayoutEffect(readMargin, [readMargin, cols, items.length, totalSize]);
  useEffect(() => {
    const el = containerRef.current;
    const scroller = scrollRef.current;
    if (!el || !scroller) return;
    let frame = 0;
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          readMargin();
        });
    };
    const observer = new ResizeObserver(schedule);
    // Rows above settle from estimate to measured height, which slides this grid down
    // without resizing it. Every box up to the scroller does grow, so watching the chain
    // catches a sibling's reflow without reading layout on each scrolled frame.
    for (let node: HTMLElement | null = el; node && node !== scroller; node = node.parentElement)
      observer.observe(node);
    observer.observe(scroller);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [readMargin, scrollRef]);

  const findAnchor = (anchor: string): number | null => {
    const el = containerRef.current;
    const scroller = scrollRef.current;
    if (!anchorName || !getKey || !el || !scroller || el.clientWidth <= 0) return null;
    if (!anchor.startsWith(`${anchorName}:`)) return null;
    const key = anchor.slice(anchorName.length + 1);
    const index = items.findIndex((item, i) => String(getKey(item, i)) === key);
    const row = index < 0 ? undefined : rowVirtualizer.measurementsCache[Math.floor(index / cols)];
    if (!row) return null;
    const top =
      el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    return top + row.start - scrollMargin;
  };
  const latestFind = useRef(findAnchor);
  useLayoutEffect(() => {
    latestFind.current = findAnchor;
  });
  const findable = !!anchorName && !paused && items.length > 0;
  const find = useCallback((anchor: string) => latestFind.current(anchor), []);
  const register = useCallback(() => {
    const scroller = scrollRef.current;
    if (!findable || !scroller) return;
    return registerAnchorFinder(scroller, find);
  }, [findable, scrollRef, find]);
  useLayoutEffect(register, [register]);
  // A list that opens together with its page comes before the page's own scroller, so it asks again.
  useEffect(register, [register]);

  if (items.length === 0) return null;

  return (
    <div ref={containerRef} className={className}>
      <div className="relative w-full" style={{ height: rowVirtualizer.getTotalSize() }}>
        {rowVirtualizer.getVirtualItems().map((row) => {
          const start = row.index * cols;
          const slice = items.slice(start, start + cols);
          return (
            <div
              key={row.key}
              data-index={row.index}
              ref={rowVirtualizer.measureElement}
              className="absolute start-0 grid w-full"
              style={{
                transform: `translateY(${row.start - scrollMargin}px)`,
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                columnGap: gapX,
              }}
            >
              {slice.map((item, i) => {
                const index = start + i;
                const key = getKey ? getKey(item, index) : index;
                return (
                  <div
                    key={key}
                    data-scroll-anchor={anchorName && getKey ? `${anchorName}:${key}` : undefined}
                  >
                    {renderItem(item, index)}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
