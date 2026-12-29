import { useEffect, useMemo, useRef, type RefObject } from "react";
import day from "@/assets/welcome/day.webp";
import boat from "@/assets/welcome/day-boat.webp";
import pierPicture from "@/assets/welcome/day-pier.webp";
import night from "@/assets/welcome/night.webp";
import { cut } from "@/components/first-run/welcome/day-scene";
import { pierPath } from "@/components/first-run/welcome/night-scene";
import type { NightLayout } from "@/lib/first-run/welcome";
import { drawReflection } from "./reflection";

type SceneProps = {
  w: number;
  h: number;
  /** Turned round for a language that reads from the right. */
  mirrored: boolean;
};

const turned = (mirrored: boolean) => (mirrored ? { transform: "scaleX(-1)" } : undefined);

/** The dark water, the pier and its lamps. Nothing in it moves. */
export function BpNightScene({
  w,
  h,
  mirrored,
  layout,
  word,
  lit,
}: SceneProps & {
  layout: NightLayout;
  /** The word over the water, which the water mirrors. */
  word: RefObject<HTMLElement | null>;
  lit: string | null;
}) {
  const { unit, horizon, deck, pierStart, lamps } = layout;
  const pier = useMemo(() => pierPath(layout, w), [layout, w]);
  const water = horizon + 1.35 * unit;
  const mirror = useRef<HTMLCanvasElement | null>(null);
  // The word comes after the picture in the page, so it is there only once both are.
  useEffect(() => {
    if (lit && mirror.current && word.current)
      drawReflection(mirror.current, word.current, { w, h, layout });
  }, [lit, w, h, layout, word]);

  return (
    <div className="bpf-scene" style={turned(mirrored)} aria-hidden>
      <img src={night} alt="" draggable={false} className="bpf-base" />
      <svg width={w} height={h}>
        <path
          d={pier}
          fill="rgb(16,21,32)"
          opacity={0.32}
          transform={`matrix(1 0 0 -1 0 ${2 * water})`}
        />
      </svg>
      <canvas
        key={lit ?? ""}
        ref={mirror}
        className="bpf-mirror"
        data-lit={lit ? "" : undefined}
        style={turned(mirrored)}
      />
      <svg width={w} height={h}>
        <defs>
          <linearGradient id="bpf-rim">
            <stop offset="0" stopColor="rgb(112,103,88)" stopOpacity="0.55" />
            <stop offset="0.14" stopColor="rgb(112,103,88)" />
            <stop offset="0.55" stopColor="rgb(112,103,88)" />
            <stop offset="1" stopColor="rgb(112,103,88)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={pier} fill="rgb(21,26,28)" />
        <rect
          x={pierStart}
          y={deck}
          width={Math.max(0, w - 2 * pierStart + 7.7 * unit)}
          height={Math.max(1, unit * 0.05)}
          fill="url(#bpf-rim)"
          opacity={lit ? 1 : 0}
        />
        {lamps.map((x) => (
          <rect
            key={x}
            x={x - unit * 0.028}
            y={deck - unit * 1.75}
            width={unit * 0.056}
            height={unit * 1.75}
            fill="rgb(24,29,32)"
          />
        ))}
      </svg>
      {lamps.map((x) => (
        <i key={x} className="bpf-lamp" style={{ left: x, top: deck - unit * 1.78, fontSize: unit }} />
      ))}
    </div>
  );
}

/** The pier and the boat from above. */
export function BpDayScene({ h, mirrored }: SceneProps) {
  return (
    <div className="bpf-scene" style={turned(mirrored)} aria-hidden>
      <img src={day} alt="" draggable={false} className="bpf-base bpf-base-day" />
      <div className="bpf-shade" />
      <img src={boat} alt="" draggable={false} style={cut(h, 930, 460, 380, 600)} />
      <img src={pierPicture} alt="" draggable={false} style={cut(h, 400, 0, 720, 1560)} />
    </div>
  );
}
