import { useEffect, useMemo, useRef } from "react";
import { Poster } from "@/components/poster";
import { CustomArtwork } from "@/components/custom-artwork";
import { HarborMark } from "@/components/icons/harbor-mark";
import type { Meta } from "@/lib/cinemeta";
import { isAndroidTv } from "@/lib/platform";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { bpBoxPx, bpCardArt, bpViewportWidth, type BpArtBox } from "./bp-art";
import { bpBootSplashDismiss, bpBootSplashUp, bpBootWaves } from "./bp-boot-splash";
import { bpIntroPoolLoad } from "./bp-intro-pool";
import { useBpStudio } from "./studio";

const WAVE =
  "M1890 377C1890 377 1635 274 1498 276C1362 278 1249 388 1112 387C955 386 820 271 663 271C518 271 399 387 254 387C90 387 -54 271 -219 271C-360 271 -476 387 -617 387C-769 387 -897 271 -1048 271C-1192 271 -1312 387 -1456 387C-1626 387 -1776 271 -1946 271C-2085 271 -2199 387 -2338 387C-2480 387 -2597 271 -2739 271C-2859 271 -2949 387 -3069 387C-3194 387 -3290 271 -3415 271C-3520 271 -3591 387 -3696 387C-3818 387 -3910 271 -4032 271C-4140 271 -4215 387 -4323 387C-4441 387 -4548 271 -4646 271C-4744 271 -4937 382 -4937 382";
const COLUMNS = 8;
const PER_COLUMN = 6;
const GUTTER: BpArtBox = { min: 10, vw: 1, max: 20 };

function bpIntroCellWidth(): number {
  return (bpViewportWidth() - (COLUMNS + 1) * bpBoxPx(GUTTER)) / COLUMNS;
}

const SPEEDS = [46, 62, 52, 70, 56, 66, 50, 60];
const DELAYS = [-8, -22, -4, -31, -14, -26, -11, -18];
const DIRS = ["up", "down", "up", "down", "up", "down", "up", "down"] as const;

function BpIntroColumn({ idx, posters }: { idx: number; posters: string[] }) {
  // Guarded in JS, not with motion-reduce, because the animation is an inline
  // style and inline styles outrank the class Tailwind would emit for it.
  const reduce = useReducedMotion();
  const slice = useMemo(() => {
    const out: (string | null)[] = [];
    for (let i = 0; i < PER_COLUMN; i += 1) {
      const k = (idx * PER_COLUMN + i) % Math.max(posters.length, 1);
      out.push(posters[k] ?? null);
    }
    return out;
  }, [idx, posters]);

  return (
    <div className="h-full flex-1 overflow-hidden">
      <div
        className="flex flex-col gap-[clamp(10px,1vw,20px)] will-change-transform"
        // This was the only unguarded infinite animation under [data-bp-root],
        // and the reduced-motion blanket in bp-tokens made it worse rather than
        // better: it sets animation-duration to 1ms, which for a loop is a
        // thousand cycles a second, so the columns thrashed instead of stopping.
        style={
          reduce
            ? undefined
            : {
                animation: `splash-scroll-${DIRS[idx]} ${SPEEDS[idx]}s linear infinite`,
                animationDelay: `${DELAYS[idx]}s`,
              }
        }
      >
        {[...slice, ...slice].map((url, i) => (
          <Poster key={i} src={url ?? undefined} seed={`bp-intro-${idx}-${i}`} className="w-full" />
        ))}
      </div>
    </div>
  );
}

export function BpIntro({ pool, leaving }: { pool: Meta[]; leaving: boolean }) {
  // Studio opens on a flat page: the mark and a thin ring, no poster wall.
  const studio = useBpStudio();
  const frozen = useRef<string[] | null>(null);
  // Read once, at the first render, so the mosaic is never blank while the
  // shell is still fetching rows. Reading it inside the effect below would be
  // one paint too late and the viewer would see the placeholder blocks first.
  const remembered = useRef<string[] | null>(null);
  if (remembered.current === null) remembered.current = bpIntroPoolLoad();
  // The boot splash draws this same mark in the same place, so the handoff is
  // a removal and not a cross-fade. Fading two identical images through each
  // other reads as a flicker, which is the artefact this whole pass is for.
  const handoff = useRef(bpBootSplashUp());
  const waves = useRef(bpBootWaves());
  useEffect(() => {
    bpBootSplashDismiss(false);
  }, []);

  if (!frozen.current) {
    const live = pool.map((m) => m.poster).filter((p): p is string => !!p);
    const urls = live.length >= COLUMNS * 2 ? live : remembered.current;
    if (urls.length >= COLUMNS * 2) {
      const shuffled = [...urls];
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = (i * 2654435761) % (i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const cell = bpIntroCellWidth();
      frozen.current = shuffled.slice(0, COLUMNS * PER_COLUMN).map((u) => bpCardArt(u, cell) ?? u);
    }
  }

  const posters = frozen.current ?? [];

  return (
    <div
      aria-hidden
      className={`absolute inset-0 z-[60] overflow-hidden bg-[var(--bp-void)] ${
        leaving
          ? isAndroidTv()
            ? "[animation:bp-fade-out_200ms_linear_forwards]"
            : "[animation:bp-intro-out_620ms_var(--bp-ease)_forwards]"
          : ""
      } motion-reduce:[animation:none]`}
    >
      {/* Not on a television: ninety-six posters and eight drifting columns, decoded
          and painted in the seconds home needs to build itself behind them. */}
      {!isAndroidTv() && !studio && (
        <div className="absolute inset-0 flex gap-[clamp(10px,1vw,20px)] px-[clamp(10px,1vw,20px)] opacity-[0.5] [animation:bp-intro-bed_1400ms_var(--bp-ease)_both] motion-reduce:[animation:none]">
          {Array.from({ length: COLUMNS }, (_, col) => (
            <BpIntroColumn key={col} idx={col} posters={posters} />
          ))}
        </div>
      )}

      {!studio && (
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse at center, color-mix(in oklab, var(--bp-void) 62%, transparent) 0%, color-mix(in oklab, var(--bp-void) 88%, transparent) 52%, var(--bp-void) 100%)",
          }}
        />
      )}

      <div className="relative flex h-full flex-col items-center justify-center gap-[clamp(28px,4.5vh,64px)]">
        <CustomArtwork
          role="launch"
          className="h-[min(22vh,200px)] w-[min(24vw,200px)]"
          fallback={<BpIntroMark settled={handoff.current} />}
        />
        {waves.current ? (
          <BpIntroWaves at={waves.current.at} />
        ) : (
          <BpIntroSpinner settled={handoff.current} />
        )}
      </div>
    </div>
  );
}

// When the boot splash already drew the mark (index-tv.html, same size and place)
// it is simply left standing. Otherwise it arrives once, with the name beside it.
function BpIntroMark({ settled }: { settled: boolean }) {
  if (settled) {
    return (
      <div className="h-[min(22vh,200px)] w-[min(24vw,200px)]">
        <HarborMark className="h-full w-full text-ink" />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-[0.22em] whitespace-nowrap font-display text-[min(13vw,176px)] font-medium leading-none text-ink [animation:bp-intro-mark_1200ms_var(--bp-ease)_both] motion-reduce:[animation:none]">
      <HarborMark className="h-[0.86em] w-[0.86em] shrink-0" />
      Pier
    </div>
  );
}

/** The waves of index-tv.html, which has their styles, going on from where they were. */
function BpIntroWaves({ at }: { at: number }) {
  return (
    <div id="pier-waves" style={{ "--at": `${-Math.round(at)}ms` } as React.CSSProperties}>
      {[0, 1, 2].map((n) => (
        <b key={n}>
          <i>
            <i>
              <i>
                <i>
                  <svg viewBox="-4937 250 6827 160">
                    {n === 0 ? (
                      <path
                        id="pier-wave"
                        d={WAVE}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="33"
                        strokeLinecap="round"
                      />
                    ) : (
                      <use href="#pier-wave" />
                    )}
                  </svg>
                </i>
              </i>
            </i>
          </i>
        </b>
      ))}
    </div>
  );
}

function BpIntroSpinner({ settled }: { settled: boolean }) {
  return (
    <span
      className={`relative block ${
        settled
          ? ""
          : "[animation:bp-intro-spinner-in_900ms_var(--bp-ease)_500ms_both] motion-reduce:[animation:none]"
      }`}
      style={{ width: "clamp(34px, 4.4vh, 58px)", height: "clamp(34px, 4.4vh, 58px)" }}
    >
      <svg viewBox="0 0 50 50" className="h-full w-full" fill="none">
        <circle
          cx="25"
          cy="25"
          r="20"
          stroke="currentColor"
          strokeWidth="3"
          className="text-ink/12"
        />
        <circle
          cx="25"
          cy="25"
          r="20"
          stroke="var(--bp-touch)"
          strokeWidth="3"
          strokeLinecap="round"
          className="origin-center [animation:bp-intro-spin_1300ms_cubic-bezier(0.5,0,0.5,1)_infinite,bp-intro-dash_2000ms_ease-in-out_infinite] motion-reduce:[animation:none]"
          style={{ strokeDasharray: "1, 126" }}
        />
      </svg>
    </span>
  );
}
