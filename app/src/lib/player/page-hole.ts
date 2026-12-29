/**
 * On the computer the video is a native surface under the web page. A player over the whole window
 * only needs a clear page behind it, but one that sits in a page has that page's own background, and
 * whatever lies under it, between itself and the video. Everything painted there gets a hole the
 * size of the stage; the rest of the page keeps its look.
 */
type Undo = () => void;
type Hole = { left: number; top: number; right: number; bottom: number };
type Cut = (stage: Hole) => void;

const FAR = 100000;
const px = (value: number) => `${value.toFixed(2)}px`;
const clear = (color: string) =>
  !color || color === "transparent" || /^rgba\(.*,\s*0\)$/.test(color) || /\/\s*0\)$/.test(color);

function setStyle(el: HTMLElement, name: string, value: string): Undo {
  const old = el.style.getPropertyValue(name);
  const rank = el.style.getPropertyPriority(name);
  el.style.setProperty(name, value, "important");
  return () => (old ? el.style.setProperty(name, old, rank) : el.style.removeProperty(name));
}

const MOVES = "transform, translate, scale, opacity, width, height, left, top, right, bottom";

/**
 * A color that fades leaves the video covered meanwhile and reads as see-through right after it came
 * back. With reduced motion every element has such a (very short) fade.
 */
function noFade(el: HTMLElement): Undo {
  const own = getComputedStyle(el).transitionProperty || "all";
  const kept = own
    .split(",")
    .map((name) => name.trim())
    .filter((name) => !/^(background|clip-path)/.test(name))
    .map((name) => (name === "all" ? MOVES : name));
  const back = setStyle(el, "transition-property", kept.join(", ") || "none");
  return () => {
    // The old look has to count before the fades are back.
    void getComputedStyle(el).backgroundColor;
    void getComputedStyle(el).clipPath;
    back();
  };
}

/** The same flat color in four strips around the stage. A clip would cut the player's buttons too. */
function hollow(el: HTMLElement, color: string, undo: Undo[]): Cut {
  const strip = `linear-gradient(${color}, ${color})`;
  undo.push(
    noFade(el),
    setStyle(el, "background-color", "transparent"),
    setStyle(el, "background-image", [strip, strip, strip, strip].join(", ")),
    setStyle(el, "background-repeat", "no-repeat"),
    setStyle(el, "background-origin", "border-box"),
    setStyle(el, "background-clip", "border-box"),
    setStyle(el, "background-attachment", "scroll"),
    setStyle(el, "background-position", "0 0"),
    setStyle(el, "background-size", "100% 100%"),
  );
  return (stage) => {
    const box = el.getBoundingClientRect();
    const left = Math.max(0, stage.left - box.left);
    const right = Math.max(0, stage.right - box.left);
    const top = Math.max(0, stage.top - box.top);
    const bottom = Math.max(0, stage.bottom - box.top);
    // The last strips end with the element, which can grow without the stage moving.
    // The side strips reach a pixel into the other two, so no light shows between them.
    const middle = `${px(Math.max(0, bottom - top) + 2)}`;
    el.style.setProperty(
      "background-position",
      `0 0, 0 ${px(bottom)}, 0 ${px(top - 1)}, ${px(right)} ${px(top - 1)}`,
      "important",
    );
    el.style.setProperty(
      "background-size",
      `100% ${px(top)}, 100% calc(100% - ${px(bottom)}), ${px(left)} ${middle}, calc(100% - ${px(right)}) ${middle}`,
      "important",
    );
  };
}

/** Something that lies under the player without holding it: the hole is cut right through. */
function pierce(el: HTMLElement, undo: Undo[]): Cut {
  undo.push(noFade(el), setStyle(el, "clip-path", "none"));
  return (stage) => {
    const box = el.getBoundingClientRect();
    const [left, top] = [stage.left - box.left, stage.top - box.top];
    const [right, bottom] = [stage.right - box.left, stage.bottom - box.top];
    const around = `M${-FAR} ${-FAR}H${FAR}V${FAR}H${-FAR}Z`;
    const hole = `M${left} ${top}H${right}V${bottom}H${left}Z`;
    el.style.setProperty("clip-path", `path(evenodd, "${around} ${hole}")`, "important");
  };
}

const level = (style: CSSStyleDeclaration) => Number.parseInt(style.zIndex, 10) || 0;

/** Those beside `child` that are painted before it. */
function under(child: HTMLElement): HTMLElement[] {
  const own = level(getComputedStyle(child));
  const found: HTMLElement[] = [];
  let before = true;
  for (const el of child.parentElement?.children ?? []) {
    if (el === child) {
      before = false;
      continue;
    }
    if (!(el instanceof HTMLElement)) continue;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") continue;
    if (style.display === "contents") {
      if (before) found.push(...([...el.children].filter((x) => x instanceof HTMLElement) as HTMLElement[]));
      continue;
    }
    const z = level(style);
    if (z < own || (z === own && before)) found.push(el);
  }
  return found;
}

/**
 * Cuts the hole for `stage`. `place` moves it along with the stage, `close` gives everything its own
 * look back.
 */
export function cutPageHole(stage: HTMLElement): { place: () => void; close: () => void } {
  const undo: Undo[] = [noFade(stage), setStyle(stage, "background-color", "transparent")];
  const cuts: Cut[] = [];
  const frames: HTMLElement[] = [];
  const root = stage.ownerDocument.documentElement;
  for (let el = stage; el !== root && el.parentElement; el = el.parentElement) {
    const parent = el.parentElement;
    for (const other of under(el)) cuts.push(pierce(other, undo));
    const style = getComputedStyle(parent);
    const picture = style.backgroundImage !== "none" && style.backgroundImage !== "";
    if (parent !== root && /hidden|auto|scroll|clip/.test(style.overflow)) frames.push(parent);
    if (parent === root) {
      // The page itself is see-through while a video plays; around the stage it is not.
      cuts.push(hollow(parent, "var(--color-canvas)", undo));
    } else if (picture || !clear(style.backgroundColor)) {
      // A picture can't have a hole; while a video plays in it the page keeps its plain color.
      cuts.push(
        hollow(parent, clear(style.backgroundColor) ? "var(--color-canvas)" : style.backgroundColor, undo),
      );
    }
  }
  let last = "";
  const place = () => {
    // What a scrolled page or a window in the page cuts off the stage is no hole in what lies under it.
    const { left, top, right, bottom } = stage.getBoundingClientRect();
    const hole = { left, top, right, bottom };
    for (const frame of frames) {
      const box = frame.getBoundingClientRect();
      hole.left = Math.max(hole.left, box.left);
      hole.top = Math.max(hole.top, box.top);
      hole.right = Math.max(hole.left, Math.min(hole.right, box.right));
      hole.bottom = Math.max(hole.top, Math.min(hole.bottom, box.bottom));
    }
    const now = `${hole.left},${hole.top},${hole.right},${hole.bottom}`;
    if (now === last) return;
    last = now;
    for (const cut of cuts) cut(hole);
  };
  place();
  return {
    place,
    close: () => {
      for (const back of undo.reverse()) back();
    },
  };
}
