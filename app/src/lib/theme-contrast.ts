type Rgba = [number, number, number, number];

/** A theme's own colours are written as hex, rgb() or a nearly grey oklch(). Null for anything else. */
function read(value: string | undefined): Rgba | null {
  const s = (value ?? "").trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s)?.[1];
  if (hex) {
    const h = hex.length === 3 ? hex.replace(/./g, (c) => c + c) : hex;
    const at = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return [at(0), at(2), at(4), h.length === 8 ? at(6) / 255 : 1];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?/i.exec(s);
  if (rgb) return [+rgb[1], +rgb[2], +rgb[3], rgb[4] === undefined ? 1 : +rgb[4]];
  const lch = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+[\d.]+(?:\s*\/\s*([\d.]+))?/i.exec(s);
  if (!lch || +lch[3] > 0.05) return null;
  const y = (lch[2] ? +lch[1] / 100 : +lch[1]) ** 3;
  const grey = 255 * (y <= 0.0031308 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - 0.055);
  return [grey, grey, grey, lch[4] === undefined ? 1 : +lch[4]];
}

const over = (top: Rgba, under: Rgba): Rgba => [
  ...([0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])) as [number, number, number]),
  1,
];

function light([r, g, b]: Rgba): number {
  const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const FLOOR = { "--color-ink-muted": 4.5, "--color-ink-subtle": 3 };
const GROUNDS = ["--color-canvas", "--color-surface", "--color-elevated"];

/**
 * Studio writes more small text in the two quiet inks than the old layouts did. A theme whose
 * quiet ink is too faint for that gets it moved towards its own normal text, only as far as needed.
 */
export function readableInks(
  tokens: Record<string, string>,
  /** What else the text can lie on: the lightest and the deepest part of the theme's light. */
  behind: readonly string[] = [],
): Record<string, string> {
  const ink = read(tokens["--color-ink"]);
  const canvas = read(tokens["--color-canvas"]);
  if (!ink || !canvas) return {};
  // What a see-through colour lies on is a wallpaper, so only its own tone can be judged.
  const base: Rgba = [canvas[0], canvas[1], canvas[2], 1];
  const grounds = GROUNDS.flatMap((name) => {
    const ground = read(tokens[name]);
    return ground ? [over(ground, base)] : [];
  });
  for (const tone of behind) {
    const ground = read(tone);
    if (ground) grounds.push(ground);
  }
  const out: Record<string, string> = {};
  for (const [name, floor] of Object.entries(FLOOR)) {
    const quiet = read(tokens[name]);
    if (!quiet) continue;
    const seen = (part: number, on: Rgba): Rgba => {
      const [from, to] = [over(quiet, on), over(ink, on)];
      return [0, 1, 2, 3].map((i) => from[i] + (to[i] - from[i]) * part) as Rgba;
    };
    let part = 0;
    while (part < 1 && grounds.some((on) => contrast(seen(part, on), on) < floor)) part += 0.05;
    if (part === 0) continue;
    const share = Math.round(Math.min(part, 1) * 100);
    out[name] = `color-mix(in srgb, ${tokens["--color-ink"]} ${share}%, ${tokens[name]})`;
  }
  return out;
}

/**
 * How light (in a light theme: how dark) a ground may get before the quiet text on it reads worse
 * than Studio asks for, or than it does today where that is less. In OKLab lightness.
 */
export function lightLimit(tokens: Record<string, string>, light: boolean): number | undefined {
  const canvas = read(tokens["--color-canvas"]);
  if (!canvas) return undefined;
  const base: Rgba = [canvas[0], canvas[1], canvas[2], 1];
  const inks = Object.entries(FLOOR).flatMap(([name, floor]) => {
    const quiet = read(tokens[name]);
    return quiet ? [{ quiet, floor: Math.min(floor, contrast(over(quiet, base), base)) }] : [];
  });
  if (!inks.length) return undefined;
  const readable = (l: number) => {
    const y = l ** 3;
    const grey = 255 * (y <= 0.0031308 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - 0.055);
    const on: Rgba = [grey, grey, grey, 1];
    return inks.every(({ quiet, floor }) => contrast(over(quiet, on), on) >= floor);
  };
  let l = light ? 1 : 0;
  while (l >= 0 && l <= 1 && readable(l)) l += light ? -0.005 : 0.005;
  return Math.min(1, Math.max(0, l + (light ? 0.005 : -0.005)));
}
