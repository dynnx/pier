import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { calmWall, fillWall, WALL_GAP, wallColumns, type WallTitle } from "@/lib/search-wall";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { usePageVisible } from "@/lib/visibility";
import { useKnownTitles, wallPicture } from "./known-titles";
import { Picture, tint } from "./tile";

function slowComputer(): boolean {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  return calmWall({
    cores: nav.hardwareConcurrency,
    memory: nav.deviceMemory,
    saveData: nav.connection?.saveData,
  });
}

/**
 * The person's own titles behind the search field. Places are fixed: a title that comes late
 * takes an empty one. A place without a picture is a calm tile with the name.
 */
export function ArtWall({
  onOpen,
  dim,
}: {
  onOpen: (one: WallTitle) => void;
  /** Behind "nothing found": only a hint of it, and not to click. */
  dim?: boolean;
}) {
  const { pool, settled, offline } = useKnownTitles();
  const reduced = useReducedMotion();
  const visible = usePageVisible();
  const [slow] = useState(slowComputer);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number] | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      // In steps, so dragging the window's edge does not lay it out at every pixel.
      const next: [number, number] = [
        Math.ceil((el.clientWidth || 1384) / 80) * 80,
        Math.ceil((el.clientHeight || 1000) / 80) * 80,
      ];
      setSize((old) => (old?.[0] === next[0] && old[1] === next[1] ? old : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const columns = useMemo(() => (size ? wallColumns(size[0], size[1]) : []), [size]);
  const held = useRef<{ columns: typeof columns; filled: (WallTitle | null)[] }>({
    columns: [],
    filled: [],
  });
  const filled = useMemo(() => {
    const before = held.current.columns === columns ? held.current.filled : [];
    const next = fillWall(before, columns, pool, settled || offline);
    held.current = { columns, filled: next };
    return next;
  }, [columns, pool, settled, offline]);

  // Titles in the dark around the field, or cut off by the edge, are not for the arrow keys.
  const clear = (x: number, y: number, w: number, h: number) => {
    const [width, height] = size!;
    const across = (x + w / 2 - width / 2) / 600;
    const down = (y + h / 2 - height * 0.48) / 340;
    return across ** 2 + down ** 2 > 1 && y + h / 2 > 40 && y + h / 2 < height - 60 && x + w / 2 < width - 40;
  };

  let at = 0;
  return (
    <div
      ref={box}
      className="sw-wall"
      data-dim={dim || undefined}
      data-still={reduced || slow || dim || undefined}
      data-paused={!visible || undefined}
    >
      {(pool.length > 0 || !settled) && columns.map((column, c) => (
        <div
          key={c}
          className="sw-column"
          style={{ insetInlineStart: column.x, top: column.y, width: column.width }}
        >
          {column.slots.map((slot, row) => {
            const top = column.slots
              .slice(0, row)
              .reduce((y, one) => y + one.height + WALL_GAP, column.y);
            const one = filled[at++];
            if (!one) return <span key={row} style={{ height: slot.height }} />;
            const src = wallPicture(one, slot.shape === "wide");
            return (
              <button
                key={row}
                type="button"
                tabIndex={-1}
                disabled={dim}
                data-wall-title={one.id}
                data-tv-skip={
                  dim || !clear(column.x, top, column.width, slot.height) ? "true" : undefined
                }
                style={{ height: slot.height, "--tint": tint(one.name) } as CSSProperties}
                onClick={() => onOpen(one)}
              >
                {/* Under the picture: seen when there is none. */}
                <span className="sw-name">{one.name}</span>
                <Picture src={src} width={column.width} />
                <span className="sw-words" aria-hidden>
                  <b>{one.name}</b>
                </span>
              </button>
            );
          })}
        </div>
      ))}
      <div className="sw-shade" />
      {/* Keeps clicks around the field from opening a title that is hidden in the dark. */}
      <div className="sw-guard" />
    </div>
  );
}

