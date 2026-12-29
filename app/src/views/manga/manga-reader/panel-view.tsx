import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { shotOf, WHOLE, type Shot } from "@/lib/manga/panels/camera";
import { createWheelSteps } from "@/lib/manga/panels/wheel";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import type { PanelReading } from "./hooks/use-panel-reading";
import { PageImage } from "./page-image";

const MOVE_MS = 440;
const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const moved = (shot: Shot, scale = 1) => `translate(${shot.x}px, ${shot.y}px) scale(${scale})`;

/** The four sides of the bright part, each a sheet as big as the window. */
function sides({ hole }: Shot, screen: { width: number; height: number }): string[] {
  return [
    `translate(${hole.x - screen.width}px, 0)`,
    `translate(${hole.x + hole.w}px, 0)`,
    `translate(0, ${hole.y - screen.height}px)`,
    `translate(0, ${hole.y + hole.h}px)`,
  ];
}

/** One page, brought close panel by panel. */
export function PanelView({
  reading,
  pageKey,
  url,
  headers,
  color,
  panRef,
}: {
  reading: PanelReading;
  pageKey: string;
  url: string;
  headers?: Record<string, string>;
  color: string;
  /** Moves the picture under the window, for the phone remote. */
  panRef: RefObject<((dx: number, dy: number) => void) | null>;
}) {
  const { stops, stop, size, screen, setScreen, zoom, step } = reading;
  const still = useReducedMotion();
  const view = useRef<HTMLDivElement>(null);
  const camera = useRef<HTMLDivElement>(null);
  const sheets = useRef<Array<HTMLDivElement | null>>([]);
  const box = stops[stop] ?? WHOLE;
  const target = useMemo(() => shotOf(box, size, screen, zoom), [box, size, screen, zoom]);
  const pan = useRef({ x: 0, y: 0 });
  const running = useRef<Animation[]>([]);
  const last = useRef<{ key: string; screen: unknown; shot: Shot; size: unknown } | null>(null);

  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    const measure = () => setScreen({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = camera.current;
    if (!el || !screen.width) return;
    pan.current = { x: 0, y: 0 };
    // A drag moved it by hand, which React does not know of.
    el.style.transform = moved(target);
    const from = last.current;
    last.current = { key: pageKey, screen, shot: target, size };
    // Where the picture is this moment, also halfway through a move.
    let shot = from?.shot;
    if (shot && running.current.some((one) => one.playState === "running")) {
      const now = new DOMMatrix(getComputedStyle(el).transform);
      const edge = sheets.current.map((sheet) => {
        const at = new DOMMatrix(sheet ? getComputedStyle(sheet).transform : undefined);
        return { x: at.e, y: at.f };
      });
      const x = edge[0].x + screen.width;
      const y = edge[2].y + screen.height;
      shot = {
        x: now.e,
        y: now.f,
        scale: now.a * shot.scale,
        hole: { x, y, w: edge[1].x - x, h: edge[3].y - y },
      };
    }
    for (const one of running.current.splice(0)) one.cancel();
    const jump = !shot || from?.key !== pageKey || from.screen !== screen || from.size !== size;
    if (jump || still || !shot) return;
    const timing = { duration: MOVE_MS, easing: EASE };
    running.current.push(
      el.animate(
        [{ transform: moved(shot, shot.scale / target.scale) }, { transform: moved(target) }],
        timing,
      ),
    );
    const before = sides(shot, screen);
    const after = sides(target, screen);
    sheets.current.forEach((sheet, i) => {
      if (sheet)
        running.current.push(
          sheet.animate([{ transform: before[i] }, { transform: after[i] }], timing),
        );
    });
  }, [target, screen, size, pageKey, still]);
  useEffect(() => () => running.current.forEach((one) => one.cancel()), []);

  const panBy = (dx: number, dy: number) => {
    const el = camera.current;
    if (!el) return;
    const room = { x: target.hole.w / 2, y: target.hole.h / 2 };
    pan.current = {
      x: Math.max(-room.x, Math.min(room.x, pan.current.x + dx)),
      y: Math.max(-room.y, Math.min(room.y, pan.current.y + dy)),
    };
    for (const one of running.current.splice(0)) one.cancel();
    el.style.transform = moved({
      ...target,
      x: target.x + pan.current.x,
      y: target.y + pan.current.y,
    });
  };
  panRef.current = (dx, dy) => panBy(-dx, -dy);
  useEffect(
    () => () => {
      panRef.current = null;
    },
    [panRef],
  );

  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const steps = createWheelSteps();
    const onWheel = (e: WheelEvent) => {
      if (e.defaultPrevented || e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      const line = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientHeight : 1;
      const dir = steps(e.deltaY * line, performance.now());
      if (dir) stepRef.current(dir);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const drag = useRef<{ x: number; y: number; far: boolean } | null>(null);
  const alone = stops.length === 1;

  return (
    <div
      ref={view}
      data-panel-view
      data-panel={`${stop + 1}/${stops.length}`}
      className="absolute inset-0 touch-none select-none overflow-hidden"
      style={zoom > 1 ? { cursor: "var(--harbor-cursor-grab, grab)" } : undefined}
      onPointerDown={(e) => {
        drag.current =
          zoom > 1 && e.button === 0 ? { x: e.clientX, y: e.clientY, far: false } : null;
      }}
      onPointerMove={(e) => {
        const held = drag.current;
        if (!held || !(e.buttons & 1)) return;
        const dx = e.clientX - held.x;
        const dy = e.clientY - held.y;
        if (!held.far && Math.hypot(dx, dy) < 6) return;
        drag.current = { x: e.clientX, y: e.clientY, far: true };
        panBy(dx, dy);
      }}
      onClickCapture={(e) => {
        // The end of a drag is no click on the side of the page.
        if (drag.current?.far) e.stopPropagation();
        drag.current = null;
      }}
    >
      {screen.width > 0 && (
        <div
          ref={camera}
          dir="ltr"
          className="absolute left-0 top-0 origin-top-left"
          style={{
            width: size.width * target.scale,
            height: size.height * target.scale,
            transform: moved(target),
          }}
        >
          <PageImage
            key={pageKey}
            url={url}
            headers={headers}
            cacheKey={pageKey}
            onAspect={reading.onPicture}
            className="block"
            style={{ width: "100%", height: "auto", maxWidth: "none" }}
          />
        </div>
      )}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none"
        style={{ opacity: alone ? 0 : 0.86 }}
      >
        {sides(target, screen).map((transform, i) => (
          <div
            key={i}
            ref={(el) => {
              sheets.current[i] = el;
            }}
            className="absolute inset-0"
            style={{ background: color, transform }}
          />
        ))}
      </div>
    </div>
  );
}
