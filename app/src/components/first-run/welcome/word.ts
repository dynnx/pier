import type { UiLanguage } from "@/lib/i18n";
import { languageOption } from "@/lib/first-run/welcome";

const LATIN = "Pier Welcome";
const TIGHT = -0.04;
/** These are not in the Latin font, so the computer's own font draws them. */
const OWN_FONT = new Set<UiLanguage>(["vi", "ru", "hi", "ar", "ja", "zh", "ko"]);

/** Same families as `.pw [lang]` in welcome.css. */
const family = (code: UiLanguage) =>
  OWN_FONT.has(code)
    ? { ja: '"Yu Gothic UI", ', zh: '"Microsoft YaHei UI", ', ko: '"Malgun Gothic", ' }[
        code as string
      ] ?? ""
    : "";
const fontOf = (code: UiLanguage, size: number) =>
  OWN_FONT.has(code)
    ? `500 ${size}px -apple-system, BlinkMacSystemFont, ${family(code)}"Segoe UI", "Nirmala UI", system-ui, sans-serif`
    : `500 ${size}px "${LATIN}", system-ui, sans-serif`;

export const loadWelcomeFont = () =>
  Promise.race([
    Promise.all(["400", "500", "600"].map((w) => document.fonts?.load(`${w} 20px "${LATIN}"`))),
    new Promise((done) => setTimeout(done, 1200)),
  ]).catch(() => undefined);

/** A line's width at a font size of 1, in the font and spacing of `.pw-line`. */
export function lineWidth(text: string, code: UiLanguage): number {
  const ctx = paper();
  if (!ctx) return text.length * 0.5;
  ctx.font = fontOf(code, 100);
  return ctx.measureText(text).width / 100 + (OWN_FONT.has(code) ? 0 : text.length * TIGHT);
}

/** Letters stand closer than the font puts them. Not every web view can do that by itself. */
function letters(ctx: CanvasRenderingContext2D, code: UiLanguage, size: number) {
  const text = languageOption(code).greeting;
  ctx.font = fontOf(code, size);
  ctx.textAlign = "left";
  if (OWN_FONT.has(code)) return [{ text, x: 0 }];
  return [...text].map((letter, i, all) => ({
    text: letter,
    x: ctx.measureText(all.slice(0, i + 1).join("")).width -
      ctx.measureText(letter).width +
      i * size * TIGHT,
  }));
}

export type WordShape = {
  code: UiLanguage;
  /** All in font sizes: the ink's width, where it begins, and from the middle to the baseline. */
  wide: number;
  start: number;
  drop: number;
  /** Fills its height, as Arabic and Chinese do. */
  tallScript: boolean;
};

const paper = () => document.createElement("canvas").getContext("2d");

export function wordShape(code: UiLanguage): WordShape {
  const size = 200;
  const ctx = paper();
  const text = languageOption(code).greeting;
  const tallScript = /[^\u0000-\u024f\u0400-\u04ff\u1e00-\u1eff]/.test(text);
  if (!ctx) return { code, wide: text.length * 0.55, start: 0, drop: 0.35, tallScript };
  const parts = letters(ctx, code, size);
  const last = parts[parts.length - 1];
  const from = -ctx.measureText(parts[0].text).actualBoundingBoxLeft;
  const end = ctx.measureText(last.text);
  const to = last.x + end.actualBoundingBoxRight;
  const drop = (end.fontBoundingBoxAscent - end.fontBoundingBoxDescent) / 2;
  return { code, wide: (to - from) / size, start: from / size, drop: drop / size, tallScript };
}

/** The pictures of the word the water mirrors. The word sits at the same place in both. */
export const WORD_PAPER = { w: 2048, h: 1024, base: 0.62 };

export function wordPictures(shape: WordShape, mirrored: boolean) {
  const { w, h, base } = WORD_PAPER;
  const size = Math.min(300, 1075 / shape.wide);
  const draw = (scale: number, paint: (ctx: CanvasRenderingContext2D, put: () => void) => void) => {
    const ctx = paper();
    if (!ctx) return null;
    const { canvas } = ctx;
    canvas.width = w * scale;
    canvas.height = h * scale;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const at = size * scale;
    const parts = letters(ctx, shape.code, at);
    const left = canvas.width / 2 - (shape.start + shape.wide / 2) * at;
    if (mirrored) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.fillStyle = "#fff";
    paint(ctx, () => {
      for (const p of parts) ctx.fillText(p.text, left + p.x, canvas.height * base);
    });
    return canvas;
  };
  return {
    size,
    word: draw(1, (_, put) => put()),
    // Its light, as the shadow of a word that stands outside the paper: near in red, wide in green.
    light: draw(0.25, (ctx, put) => {
      const away = 4000;
      ctx.globalCompositeOperation = "lighter";
      ctx.shadowOffsetX = mirrored ? -away : away;
      ctx.translate(-away, 0);
      for (const [colour, blur] of [
        ["#f00", 11.5],
        ["#0f0", 47.5],
      ] as const) {
        ctx.shadowColor = colour;
        ctx.shadowBlur = blur;
        put();
      }
    }),
  };
}
