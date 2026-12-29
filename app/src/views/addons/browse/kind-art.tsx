import type { ReactNode } from "react";
import type { AddonCover } from "@/lib/addons-store/link-kind";

/** Light shapes over whatever colour is behind them. `o` is how strong each is. */
const box = (key: number, x: number, y: number, w: number, h: number, o: number, r = 4) => (
  <rect key={key} x={x} y={y} width={w} height={h} rx={r} opacity={o} />
);

const SPINES = [
  [18, 150],
  [26, 178],
  [14, 132],
  [30, 196],
  [20, 160],
  [16, 184],
  [34, 142],
  [22, 172],
  [18, 200],
  [28, 154],
  [14, 166],
  [24, 188],
  [32, 136],
  [18, 176],
] as const;

function books(): ReactNode {
  let x = 22;
  return SPINES.map(([w, h], n) => {
    const at = x;
    x += w + 4;
    return (
      <g key={n}>
        {box(0, at, 240 - h, w, h + 20, 0.16 + (n % 4) * 0.07, 3)}
        {box(1, at + 4, 240 - h + 14, w - 8, 3, 0.35, 1.5)}
      </g>
    );
  });
}

const DRAWN: Record<AddonCover, () => ReactNode> = {
  books,
  manga: () => (
    <>
      <path d="M40 0h150l-24 120H16z" opacity=".3" />
      <path d="M206 0h190l-10 74-200 34z" opacity=".18" />
      <path d="M182 126l204-35-22 161H158z" opacity=".36" />
      <path d="M12 138h138l-22 114H-8z" opacity=".22" />
      <g stroke="currentColor" strokeWidth="2.5" opacity=".5">
        <path d="M280 176l84-62M280 176l96-22M280 176l88 26M280 176l66 70M280 176l6 76M280 176l-60 72M280 176l-106 34M280 176l-94-20M280 176l-40-50M280 176l28-68" />
      </g>
    </>
  ),
  comics: () => (
    <>
      {box(0, 30, 24, 156, 92, 0.26, 6)}
      {box(1, 200, 24, 170, 142, 0.18, 6)}
      {box(2, 30, 130, 156, 122, 0.18, 6)}
      {box(3, 200, 180, 170, 72, 0.3, 6)}
      {Array.from({ length: 48 }, (_, n) => (
        <circle
          key={`d${n}`}
          cx={214 + (n % 8) * 20}
          cy={40 + Math.floor(n / 8) * 22}
          r={7 - Math.floor(n / 8)}
          opacity=".3"
        />
      ))}
    </>
  ),
  anime: () => (
    <>
      <circle cx="286" cy="92" r="58" opacity=".5" />
      <path d="M0 196c60-52 116-52 176-12s136 26 224-34v110H0z" opacity=".2" />
      <path d="M0 226c84-46 158-26 232-6 62 16 116 2 168-20v60H0z" opacity=".3" />
      <path
        d="M46 70h92a12 12 0 0 0 0-24h-14a22 22 0 0 0-42-6 16 16 0 0 0-24 8H46a11 11 0 0 0 0 22z"
        opacity=".28"
      />
    </>
  ),
  video: () => (
    <>
      <path d="M0 126L400-30v312z" opacity=".12" />
      <path d="M0 126L400 26v200z" opacity=".16" />
      {box(0, 262, 58, 118, 136, 0.42, 8)}
      {[0, 1, 2, 3, 4, 5, 6].map((n) => box(n + 1, 34 + n * 30, 214, 16, 11, 0.32, 3))}
    </>
  ),
  live: () => (
    <>
      <g fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round">
        <path d="M214 160a48 48 0 1 1 72 0" opacity=".5" />
        <path d="M184 186a88 88 0 1 1 132 0" opacity=".34" />
        <path d="M154 212a128 128 0 1 1 192 0" opacity=".22" />
        <path d="M124 238a168 168 0 1 1 252 0" opacity=".13" />
      </g>
      <circle cx="250" cy="128" r="17" opacity=".75" />
      <path d="M241 150h18l12 110h-42z" opacity=".4" />
    </>
  ),
  sports: () => (
    <>
      {box(0, -20, 0, 210, 252, 0.1, 0)}
      <g fill="none" stroke="currentColor" strokeWidth="5" opacity=".4">
        <path d="M190-10v280M420 50H318v152h102" />
        <circle cx="190" cy="126" r="62" />
      </g>
      <circle cx="262" cy="92" r="20" opacity=".75" />
    </>
  ),
  subtitles: () => (
    <>
      {box(0, 60, 40, 132, 18, 0.16, 9)}
      {box(1, 204, 40, 88, 18, 0.16, 9)}
      {box(2, 96, 78, 200, 18, 0.24, 9)}
      {box(3, 40, 126, 118, 24, 0.7, 12)}
      {box(4, 170, 126, 190, 24, 0.7, 12)}
      {box(5, 84, 162, 230, 24, 0.7, 12)}
      {box(6, 120, 212, 160, 18, 0.18, 9)}
    </>
  ),
  sites: () => (
    <>
      {[0, 1, 2, 3, 4, 5].map((n) => (
        <g key={n} opacity={n === 4 ? 1 : 0.55}>
          {box(0, 24 + (n % 3) * 122, 34 + Math.floor(n / 3) * 98, 110, 68, 0.4, 9)}
          {box(1, 24 + (n % 3) * 122, 110 + Math.floor(n / 3) * 98, 66, 7, 0.4, 3.5)}
          <path
            d={`M${72 + (n % 3) * 122} ${57 + Math.floor(n / 3) * 98}l20 11-20 11z`}
            opacity=".8"
          />
        </g>
      ))}
    </>
  ),
};

/** A quiet drawing of what an add-on is for, in the colour of the text around it. */
export function KindArt({ cover, className }: { cover: AddonCover; className?: string }) {
  return (
    <svg
      viewBox="0 0 400 252"
      preserveAspectRatio="xMidYMid slice"
      fill="currentColor"
      aria-hidden
      data-kind-art={cover}
      className={className}
    >
      {DRAWN[cover]()}
    </svg>
  );
}
