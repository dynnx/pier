const EASE = { open: "cubic-bezier(0.32, 0.72, 0, 1)", close: "cubic-bezier(0.23, 1, 0.32, 1)" };

export type Tile = { art: HTMLElement; keys: boolean };
let pressed: (Tile & { at: number }) | null = null;

/** Notes the tile a window is about to open from. A press by key has no pointer clicks in it. */
export function noteTile(hit: HTMLElement, clicks: number): void {
  const art = hit.closest(".ab-card")?.querySelector<HTMLElement>(".ab-card-art");
  if (art) pressed = { art, keys: clicks === 0, at: performance.now() };
}

/** The tile that was pressed just now, once. */
export function takeTile(): Tile | null {
  const tile = pressed;
  pressed = null;
  return tile && performance.now() - tile.at < 1500 ? tile : null;
}

/** Its place on the screen, when it can be seen there. */
function placeOf(el: HTMLElement): DOMRect | null {
  if (!el.isConnected) return null;
  const at = el.getBoundingClientRect();
  const seen =
    at.width > 0 &&
    at.bottom > 60 &&
    at.top < innerHeight - 40 &&
    at.right > 0 &&
    at.left < innerWidth;
  return seen ? at : null;
}

const url = (src: string) => `url("${src.replace(/["\\\n]/g, encodeURIComponent)}")`;

/**
 * The picture of a tile grows into the wide one of the window, or goes back into it. Null when
 * there is no picture on both sides to move; the window then comes and goes in its usual way.
 */
export function movePicture(
  tile: Tile,
  frame: HTMLElement,
  open: boolean,
): { moves: Animation[]; done: () => void } | null {
  const wide = frame.querySelector<HTMLElement>(".ab-wide");
  const from = tile.art.querySelector<HTMLImageElement>(":scope > .ab-pic[data-here]");
  const a = placeOf(tile.art);
  if (!wide || !from || !a) return null;
  const b = wide.getBoundingClientRect();
  // Scrolled away, there is nothing left of it to go back.
  if (!b.width || !b.height || b.bottom < b.height * 0.4) return null;
  // The large one may still be on its way. The small one stands there until it has come.
  if (open) {
    wide.style.backgroundImage = url(from.currentSrc || from.src);
    wide.style.backgroundSize = "cover";
    wide.style.backgroundPosition = from.style.objectPosition;
  }
  const flyer = wide.cloneNode(true) as HTMLElement;
  flyer.classList.add("ab-flyer");
  Object.assign(flyer.style, {
    left: `${b.left}px`,
    top: `${b.top}px`,
    width: `${b.width}px`,
    height: `${b.height}px`,
  });
  document.body.append(flyer);
  const k = Math.max(a.width / b.width, a.height / b.height);
  const x = (b.width - a.width / k) / 2;
  const y = (b.height - a.height / k) / 2;
  const round = Number.parseFloat(getComputedStyle(frame).borderTopLeftRadius) || 0;
  const small: Keyframe = {
    transform: `translate(${a.left - x * k - b.left}px, ${a.top - y * k - b.top}px) scale(${k})`,
    clipPath: `inset(${y}px ${x}px round ${16 / k}px ${16 / k}px 0px 0px)`,
  };
  const large: Keyframe = {
    transform: "none",
    clipPath: `inset(0px 0px round ${round}px ${round}px 0px 0px)`,
  };
  wide.style.visibility = tile.art.style.visibility = "hidden";
  const moves = [
    flyer.animate(open ? [small, large] : [large, small], {
      duration: open ? 380 : 260,
      easing: open ? EASE.open : EASE.close,
      fill: "both",
    }),
    frame.animate([{ opacity: open ? 0 : 1 }, { opacity: open ? 1 : 0 }], {
      duration: open ? 240 : 170,
      delay: open ? 70 : 0,
      easing: EASE.close,
      fill: open ? "backwards" : "forwards",
    }),
  ];
  if (open)
    for (const part of frame.querySelectorAll<HTMLElement>(
      ".ab-panel > :not(header), .ab-panel > header > :not(.ab-wide)",
    ))
      moves.push(
        part.animate(
          [
            { opacity: 0, transform: "translateY(14px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 300, delay: 120, easing: EASE.close, fill: "backwards" },
        ),
      );
  let over = false;
  const done = () => {
    if (over) return;
    over = true;
    flyer.remove();
    wide.style.visibility = tile.art.style.visibility = "";
  };
  moves[0]!.finished.then(done, done);
  return { moves, done };
}
