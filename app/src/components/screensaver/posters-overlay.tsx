import { useState } from "react";
import { ScreensaverBrand, ScreensaverClockFace, useScreensaverClock } from "./screensaver-clock";
import "./posters-overlay.css";

const COLUMNS = 8;

/** The covers of one column twice, so it can go round without an end. */
function Column({ posters, index, reduce }: { posters: string[]; index: number; reduce: boolean }) {
  const [broken, setBroken] = useState<readonly string[]>([]);
  const kept = posters.filter((url) => !broken.includes(url));
  // Half of the column must reach over the whole height, also in a narrow window.
  const half = Array.from(
    { length: kept.length && Math.max(6, kept.length) },
    (_, i) => kept[i % kept.length],
  );
  return (
    <div
      className="poster-wall-column flex flex-col"
      style={{
        animationDuration: `${half.length * 26 + index * 7}s`,
        animationDirection: index % 2 ? "reverse" : "normal",
        animationPlayState: reduce ? "paused" : undefined,
      }}
    >
      {[...half, ...half].map((url, i) => (
        <img
          key={`${i}:${url}`}
          src={url}
          alt=""
          draggable={false}
          decoding="async"
          onError={() => setBroken((now) => [...now, url])}
          className="mb-5 aspect-[2/3] w-full rounded-md object-cover"
        />
      ))}
    </div>
  );
}

export function PostersOverlay({
  posters,
  reduce,
  visible,
  onDismiss,
}: {
  posters: string[];
  reduce: boolean;
  visible: boolean;
  onDismiss: () => void;
}) {
  const { time, date } = useScreensaverClock();
  // At least four in every column, or a short library would leave a gap below. A picture comes
  // twice only when there are too few, and then not at the same height.
  const rows = Math.max(4, Math.ceil(posters.length / COLUMNS));
  const columns = Array.from({ length: COLUMNS }, (_, column) => {
    const first = column * rows + Math.floor((column * rows) / posters.length);
    return Array.from({ length: rows }, (_, row) => posters[(first + row) % posters.length]);
  });
  return (
    <div
      role="presentation"
      aria-hidden
      data-poster-wall
      onPointerDown={(e) => {
        e.preventDefault();
        onDismiss();
      }}
      className="fixed inset-0 z-[200] cursor-none select-none overflow-hidden bg-[#17181b]"
      style={{
        opacity: visible ? 1 : 0,
        transition: `opacity ${visible ? 900 : 420}ms ease-out`,
        willChange: "opacity",
      }}
    >
      <div className="absolute inset-x-5 top-0 grid grid-cols-8 items-start gap-5">
        {columns.map((column, i) => (
          <Column key={i} posters={column} index={i} reduce={reduce} />
        ))}
      </div>
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-black/45" />
      <div className="pointer-events-none absolute inset-x-0 top-0 p-10">
        <ScreensaverBrand />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 p-12">
        <ScreensaverClockFace time={time} date={date} />
      </div>
    </div>
  );
}
