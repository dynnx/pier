import { paceWater, STEADY, WATER_SIZES, type NightLayout, type TimeOfDay } from "@/lib/first-run/welcome";
import type { UiLanguage } from "@/lib/i18n";
import { createWater, STILL_PASSES, type Water } from "./water";
import type { WordShape } from "./word";

export type SceneNow = {
  w: number;
  h: number;
  shape: WordShape;
  layout: NightLayout;
  mirrored: boolean;
};

export type SceneOptions = {
  canvas: HTMLCanvasElement;
  time: TimeOfDay;
  /** Finished at once and standing still. */
  reduced: boolean;
  /** Seen before: the word is lit from the start. */
  quick: boolean;
  now: () => SceneNow;
  /** Every picture: how far the word is lit, and the seconds since the start. */
  paint: (lit: number, t: number) => void;
  /** Nothing is lit any more: the word may change. */
  show: (code: UiLanguage) => void;
  /** The start screen is gone and the page begins. */
  begin: () => void;
  /** The moving water is there, or gone. */
  water: (on: boolean) => void;
};

const ease = (from: number, to: number, x: number) => {
  const p = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return p * p * (3 - 2 * p);
};
const toward = (from: number, to: number, by: number) =>
  from < to ? Math.min(to, from + by) : Math.max(to, from - by);

/** The still picture stands at the sixth second, like the approved one. */
const STILL_AT = 6;
const LIT_AT = 3;
/** Faster screens get every second picture: slow water does not need more than about 60. */
const LEAST_MS = 12;
const PACE_PICTURES = 60;

/** Pier's start screen still covers the page. */
const covered = () => {
  const boot = document.getElementById("harbor-boot");
  return !!boot && !boot.classList.contains("gone");
};

/** The page's clock: warms the word up, changes it, and moves the water while it can be seen. */
export function runScene(o: SceneOptions) {
  let water: Water | null = null;
  let dead = false;
  let frame = 0;
  let last = 0;
  let begun = false;
  let t = o.reduced ? STILL_AT : o.quick ? LIT_AT : 0;
  let word = 1; // 0 while one word makes room for the next
  let next: UiLanguage | null = null;
  let changing = false;
  let dim = 1;
  let dimTo = 1;
  let dimFor = 0.3;
  let pass = 0;
  let dirty = true;
  let pace = STEADY;
  let pictures = 0;
  let spent = 0;

  const wake = () => {
    if (dead || frame || document.hidden) return;
    last = performance.now();
    pictures = spent = 0;
    frame = requestAnimationFrame(step);
  };
  const again = () => {
    dirty = true;
    pass = 0;
    wake();
  };
  const fit = () => {
    const s = o.now();
    water?.resize(s.w, s.h, WATER_SIZES[pace.level]);
    if (o.time === "night") water?.word(s.shape, s.layout, s.mirrored);
    again();
  };

  function step(at: number) {
    frame = 0;
    if (dead || document.hidden) return;
    const ms = at - last;
    if (ms < LEAST_MS && !dirty) {
      frame = requestAnimationFrame(step);
      return;
    }
    last = at;
    if (!begun) {
      if (covered()) {
        o.paint(0, 0);
        frame = requestAnimationFrame(step);
        return;
      }
      begun = true;
      o.begin();
    }
    const s = o.reduced ? 1 : Math.min(0.1, Math.max(0, ms / 1000));
    if (!o.reduced) t += s;
    if (next) {
      word = toward(word, 0, s / 0.14);
      if (word === 0) {
        changing = true;
        const code = next;
        next = null;
        o.show(code);
      }
    } else if (!changing) word = toward(word, 1, s / 0.32);
    const was = dim;
    dim = toward(dim, dimTo, s / dimFor);
    if (o.reduced && was !== dim) pass = 0;
    const start = o.time === "day" ? 1 : ease(0.7, LIT_AT, t);
    const lit = start * ease(0, 1, word) * ease(0, 1, dim);
    o.paint(lit, t);

    const moving = !!water && !o.reduced && !pace.still;
    if (water && o.reduced) {
      if (pass < STILL_PASSES) water.draw(t, lit, pass++);
    } else water?.draw(t, lit, -1);

    if (moving && ms < 400) {
      spent += ms;
      if (++pictures === PACE_PICTURES) {
        const to = paceWater(pace, spent / pictures);
        pictures = spent = 0;
        const other = to.level !== pace.level;
        pace = to;
        if (other) {
          const n = o.now();
          water?.resize(n.w, n.h, WATER_SIZES[pace.level]);
        }
      }
    }
    dirty = false;
    const busy =
      next !== null || (!changing && word < 1) || dim !== dimTo || (!o.reduced && t < LIT_AT);
    if (moving || busy || (o.reduced && water && pass < STILL_PASSES))
      frame = requestAnimationFrame(step);
  }

  const lost = () => {
    water = null;
    o.water(false);
    wake();
  };
  o.canvas.addEventListener("webglcontextlost", lost);
  document.addEventListener("visibilitychange", wake);
  void createWater(o.canvas, o.time, o.reduced)
    .catch(() => null)
    .then((made) => {
      if (dead) return made?.dispose();
      water = made;
      if (!made) return;
      fit();
      o.water(true);
    });
  wake();

  return {
    /** Something the picture depends on is new: the window's size, the word or its direction. */
    fit() {
      changing = false;
      fit();
    },
    say(code: UiLanguage) {
      next = code;
      again();
    },
    /** 0 puts the word out, 1 lights it again. */
    light(to: 0 | 1, seconds: number) {
      dimTo = to;
      dimFor = seconds;
      again();
    },
    stop() {
      dead = true;
      cancelAnimationFrame(frame);
      o.canvas.removeEventListener("webglcontextlost", lost);
      document.removeEventListener("visibilitychange", wake);
      water?.dispose();
    },
    /** For measuring in the browser. */
    state: () => ({ ...pace, water: !!water, t }),
  };
}
export type Scene = ReturnType<typeof runScene>;
