import { useMemo, type Ref } from "react";
import night from "@/assets/welcome/night.webp";
import { DECK, isTallWindow, type NightLayout } from "@/lib/first-run/welcome";
import type { WordShape } from "./word";

const f = Math.fround;
const fract = (x: number) => f(x - Math.floor(x));
/** `h()` of the shader, so the posts stand where the water mirrors them. */
function hash(px: number, py: number) {
  let x = fract(f(px * f(123.34)));
  let y = fract(f(py * f(456.21)));
  const add = f(f(x * f(x + f(45.32))) + f(y * f(y + f(45.32))));
  x = f(x + add);
  y = f(y + add);
  return fract(f(x * y));
}

/** The boards, the beam under them and the posts, as one outline. `pier()` in the shader is the same. */
export function pierPath({ unit, horizon, pierStart }: NightLayout, width: number) {
  const X = (x: number) => (pierStart + x * unit).toFixed(1);
  const Y = (y: number) => (horizon + (1.35 - y) * unit).toFixed(1);
  const end = (width - pierStart) / unit + 1;
  const bar = (top: number, bottom: number) =>
    `M${X(0)} ${Y(top)}H${X(end)}V${Y(bottom)}H${X(0)}Z`;
  let path = bar(DECK, DECK - 0.2) + bar(DECK - 0.39, DECK - 0.45);
  for (let at = 0; 0.35 + at * 2.6 < end; at++) {
    const lean = hash(at, 3) - 0.5;
    const half = 0.062 + 0.025 * hash(at, 8);
    const middle = (y: number) => 0.35 + at * 2.6 + lean * (0.3 + 0.1 * (y - DECK));
    const [top, foot] = [middle(DECK - 0.1), middle(0)];
    path += `M${X(top - half)} ${Y(DECK - 0.1)}H${X(top + half)}L${X(foot + half)} ${Y(0)}H${X(foot - half)}Z`;
  }
  return path;
}

/** Everything behind the word: the baked picture, the live water over it, the pier and its lamps. */
export function NightScene({
  width,
  height,
  layout,
  shape,
  greeting,
  mirrored,
  canvas,
  rim,
  echo,
}: {
  width: number;
  height: number;
  layout: NightLayout;
  shape: WordShape;
  greeting: string;
  mirrored: boolean;
  canvas: Ref<HTMLCanvasElement>;
  /** Lit with the word: its light on the boards, and its mirror image where there is no live water. */
  rim: Ref<SVGRectElement>;
  echo: Ref<HTMLDivElement>;
}) {
  const { unit, horizon, deck, font, baseline, pierStart, lamps } = layout;
  const pier = useMemo(() => pierPath(layout, width), [layout, width]);
  const water = horizon + 1.35 * unit;
  const wordEnd = pierStart + shape.wide * font + 3.4 * unit;
  return (
    <div className="pw-scene" style={mirrored ? { transform: "scaleX(-1)" } : undefined}>
      <img
        src={night}
        alt=""
        draggable={false}
        className={`pw-base ${isTallWindow(width, height) ? "pw-base-tall" : ""}`}
      />
      <svg className="pw-mirrored" width={width} height={height} aria-hidden>
        <defs>
          <filter id="pw-waves" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.004 0.055" numOctaves="2" seed="4" />
            <feDisplacementMap in="SourceGraphic" scale={unit * 1.1} xChannelSelector="R" />
          </filter>
        </defs>
        <path
          d={pier}
          fill="rgb(16,21,32)"
          opacity={0.45}
          filter="url(#pw-waves)"
          transform={`matrix(1 0 0 -1 0 ${2 * water})`}
        />
      </svg>
      <div ref={echo} className="pw-echo" aria-hidden style={{ opacity: 0 }}>
        <span
          lang={shape.code}
          className="pw-word"
          style={{
            fontSize: font,
            left: width / 2 - (shape.start + shape.wide / 2) * font,
            top: 2 * water - baseline + (shape.drop - 0.5) * font,
            transform: `scale(${mirrored ? -1 : 1}, -1)`,
          }}
        >
          {greeting}
        </span>
      </div>
      <canvas ref={canvas} className="pw-water" aria-hidden />
      <svg className="pw-pier" width={width} height={height} aria-hidden>
        <defs>
          <linearGradient
            id="pw-rim"
            gradientUnits="userSpaceOnUse"
            x1={pierStart}
            x2={wordEnd + 6 * unit}
            y1="0"
            y2="0"
          >
            <stop offset="0" stopColor="rgb(112,103,88)" stopOpacity="0.55" />
            <stop offset="0.14" stopColor="rgb(112,103,88)" />
            <stop offset="0.55" stopColor="rgb(112,103,88)" />
            <stop offset="1" stopColor="rgb(112,103,88)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={pier} fill="rgb(21,26,28)" />
        <rect
          ref={rim}
          x={pierStart}
          y={deck}
          width={wordEnd + 6 * unit - pierStart}
          height={Math.max(1, unit * 0.05)}
          fill="url(#pw-rim)"
          opacity={0}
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
      {lamps.map((x, i) => (
        <i
          key={x}
          className="pw-lamp"
          style={{
            left: x,
            top: deck - unit * 1.78,
            fontSize: unit,
            transitionDelay: `${(8 - i) * 0.056}s`,
          }}
        />
      ))}
    </div>
  );
}
