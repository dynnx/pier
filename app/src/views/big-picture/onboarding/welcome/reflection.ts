import type { NightLayout } from "@/lib/first-run/welcome";

const spot = (x: number, y: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
};
const ease = (f: number) => f * f * (3 - 2 * f);

/** Smooth noise from 0 to 1. */
function noise(x: number, y: number): number {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [ease(x - ix), ease(y - iy)];
  const top = spot(ix, iy) * (1 - fx) + spot(ix + 1, iy) * fx;
  const low = spot(ix, iy + 1) * (1 - fx) + spot(ix + 1, iy + 1) * fx;
  return top * (1 - fy) + low * fy;
}

/**
 * The word in the dark water, drawn once and then left alone: its mirror image, pulled apart into
 * flat streaks that grow as the water comes nearer. The computer app draws this live, which is too
 * much for a stick. It ends above the buttons, so nothing has to be read through it.
 */
export function drawReflection(
  canvas: HTMLCanvasElement,
  word: HTMLElement,
  { w, h, layout }: { w: number; h: number; layout: NightLayout },
): void {
  const paper = document.createElement("canvas");
  const ink = paper.getContext("2d");
  const ctx = canvas.getContext("2d");
  if (!ctx || !ink) return;
  const scale = Math.min(1, 720 / h);
  const font = layout.font * scale;
  const top = Math.round((layout.horizon + 1.9 * layout.unit) * scale);
  const tall = Math.round(h * 0.735 * scale) - top;
  if (tall <= 0) return;
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);

  // The word the right way up, from a little above its tallest letter to a little under the line.
  const above = 0.86 * font;
  const under = 0.24 * font;
  const pad = 0.4 * font;
  const wide = Math.ceil(word.offsetWidth * scale + 2 * pad);
  paper.width = wide;
  paper.height = Math.ceil(above + under);
  const style = getComputedStyle(word);
  ink.font = `${style.fontWeight} ${font}px ${style.fontFamily}`;
  // Letters stand closer than the font puts them; not every web view can do that by itself.
  const spacing = (parseFloat(style.letterSpacing) || 0) * scale;
  const text = word.textContent ?? "";
  let at = pad;
  for (const letter of spacing ? [...text] : [text]) {
    ink.fillText(letter, at, above);
    at += ink.measureText(letter).width + spacing;
  }
  const from = ink.getImageData(0, 0, wide, paper.height).data;
  const water = ctx.createImageData(wide, tall);
  const to = water.data;
  const inkAt = (x: number, y: number) =>
    x < 0 || x >= wide || y < 0 || y >= paper.height ? 0 : from[(y * wide + x) * 4 + 3];

  for (let y = 0; y < tall; y++) {
    const near = y / tall;
    // Waves lie flat far out and open up towards the viewer.
    const wave = 13 * Math.log(1 + near * 5) * (tall / 60);
    const fade = Math.min(1, near * 7) * Math.min(1, (1 - near) * 2.6);
    for (let x = 0; x < wide; x++) {
      const along = x / font;
      const push = (noise(along * 2.2, wave) - 0.5) * font * (0.1 + 0.34 * near);
      const lift = (noise(along * 3 + 40, wave * 0.6) - 0.5) * font * 0.1;
      const sx = Math.round(x + push);
      const sy = Math.round(paper.height - 1 - near * paper.height + lift);
      const lit = (inkAt(sx - 2, sy) + 2 * inkAt(sx, sy) + inkAt(sx + 2, sy)) / 4;
      if (!lit) continue;
      const shine = noise(along * 1.5 + 90, wave * 1.4 + 7);
      const i = (y * wide + x) * 4;
      to[i] = 240;
      to[i + 1] = 229;
      to[i + 2] = 205;
      to[i + 3] = lit * fade * 0.74 * ease(Math.max(0, Math.min(1, (shine - 0.22) / 0.42)));
    }
  }
  ctx.putImageData(water, Math.round(word.offsetLeft * scale - pad), top);
}
