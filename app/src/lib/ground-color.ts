/**
 * The colours behind the pages, in plain numbers, so the iPhone and Apple TV apps can follow the
 * same recipe. Everything is worked out in OKLab: lightness 0 to 1, then green–red and blue–yellow.
 */
export type Lab = readonly [l: number, a: number, b: number];
export type Rgb = readonly [r: number, g: number, b: number];

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encoded = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

export function toLab([r8, g8, b8]: Rgb): Lab {
  const [r, g, b] = [linear(r8 / 255), linear(g8 / 255), linear(b8 / 255)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Unrounded, so a caller can dither. */
export function toRgb([L, a, b]: Lab): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const out = (v: number) => 255 * encoded(clamp(v, 0, 1));
  return [
    out(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    out(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    out(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ];
}

/** The ways a theme writes its canvas: hex, rgb() and oklch(). How see-through it is does not count. */
export function readColor(value: string | undefined): Lab | null {
  const s = (value ?? "").trim();
  const lch = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)/i.exec(s);
  if (lch) {
    const hue = (+lch[4] * Math.PI) / 180;
    return [
      lch[2] ? +lch[1] / 100 : +lch[1],
      +lch[3] * Math.cos(hue),
      +lch[3] * Math.sin(hue),
    ];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s);
  if (rgb) return toLab([+rgb[1], +rgb[2], +rgb[3]]);
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s)?.[1];
  if (!hex) return null;
  const h = hex.length === 3 ? hex.replace(/./g, (c) => c + c) : hex;
  return toLab([0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb);
}

/** How a theme bends the recipe. Left out, it takes the one for every theme. */
export type GroundTune = {
  /** How much stronger the theme's hue is in the light. */
  tint?: number;
  /** Added to the light's two hue numbers. */
  warm?: readonly [a: number, b: number];
};

export type Tones = {
  light: boolean;
  /** The light at the top left, the theme's own canvas in the middle, the deep bottom right corner. */
  hi: Lab;
  mid: Lab;
  lo: Lab;
};

const LIFT = 0.105;
/** Black has nothing to lift, so its light starts from here. */
const LEAST_HI = 0.23;

/**
 * `limit` is the lightest tone (the darkest, in a light theme) the theme's quiet text can stand on.
 */
export function tonesOf(canvas: Lab, tune: GroundTune = {}, limit?: number): Tones {
  const light = canvas[0] > 0.6;
  const { tint = 1.5, warm = [0, 0] } = tune;
  const lift = light ? Math.min(0.99, canvas[0] + LIFT) : Math.max(canvas[0] + LIFT, LEAST_HI);
  // Deep, but short of black where the theme itself isn't.
  const fall = light ? canvas[0] * 0.925 : Math.max(canvas[0] * 0.62, Math.min(canvas[0], 0.14));
  // In a light theme the brighter tone has little room for colour, and the shadow carries it.
  const k = light ? 0.8 : tint;
  return {
    light,
    hi: [
      light || limit === undefined ? lift : clamp(lift, canvas[0], Math.max(limit, canvas[0])),
      canvas[1] * k + warm[0],
      canvas[2] * k + warm[1],
    ],
    mid: canvas,
    lo: [
      light && limit !== undefined ? clamp(fall, Math.min(limit, canvas[0]), canvas[0]) : fall,
      canvas[1] * (light ? 1.6 : Math.min(tint, 1.3)) + warm[0] / 3,
      canvas[2] * (light ? 1.6 : Math.min(tint, 1.3)) + warm[1] / 3,
    ],
  };
}

export const cssOf = (color: Lab, alpha = 1): string => {
  const rgb = toRgb(color).map(Math.round).join(" ");
  return alpha === 1 ? `rgb(${rgb})` : `rgb(${rgb} / ${alpha})`;
};

type Stop = readonly [at: number, alpha: number];
/** Two pools of light: how wide and high, and where their middle is, in parts of the window. */
const POOLS: readonly { size: readonly [number, number]; at: readonly [number, number]; stops: readonly Stop[] }[] = [
  { size: [0.88, 1.18], at: [0.1, -0.12], stops: [[0, 1], [0.24, 0.74], [0.48, 0.4], [0.72, 0.13], [1, 0]] },
  { size: [0.6, 0.62], at: [1, 0.34], stops: [[0, 0.38], [0.5, 0.14], [1, 0]] },
];
const FALL_ANGLE = 158;
/** The canvas holds up to here, then goes down to the deep corner. */
const FALL_FROM = 0.5;

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** The theme's own light, for every page without a picture. */
export function themeLight({ hi, mid, lo }: Tones): string {
  const pools = POOLS.map(
    ({ size, at, stops }) =>
      `radial-gradient(ellipse ${size.map(pct).join(" ")} at ${at.map(pct).join(" ")}, ` +
      `${stops.map(([p, alpha]) => `${cssOf(hi, alpha)} ${pct(p)}`).join(", ")})`,
  );
  return [
    ...pools,
    `linear-gradient(${FALL_ANGLE}deg, ${cssOf(mid)} ${pct(FALL_FROM)}, ${cssOf(lo)} 100%)`,
    `linear-gradient(${cssOf(mid)}, ${cssOf(mid)})`,
  ].join(", ");
}

const mix = (from: Lab, to: Lab, part: number): Lab => [
  from[0] + (to[0] - from[0]) * part,
  from[1] + (to[1] - from[1]) * part,
  from[2] + (to[2] - from[2]) * part,
];

function alphaAt(stops: readonly Stop[], at: number): number {
  for (let i = 1; i < stops.length; i++) {
    const [p, alpha] = stops[i];
    const [q, before] = stops[i - 1];
    if (at <= p) return before + ((alpha - before) * (at - q)) / (p - q);
  }
  return 0;
}

/** The same light as a number, at a place in the window (0 to 1 both ways) with this shape. */
export function themeLightAt({ hi, mid, lo }: Tones, x: number, y: number, shape = 16 / 9): Lab {
  const turn = (FALL_ANGLE * Math.PI) / 180;
  const [dx, dy] = [Math.sin(turn) * shape, -Math.cos(turn)];
  const along = 0.5 + ((x - 0.5) * shape * Math.sin(turn) - (y - 0.5) * Math.cos(turn)) / (Math.abs(dx) + Math.abs(dy));
  let out = mix(mid, lo, clamp((along - FALL_FROM) / (1 - FALL_FROM), 0, 1));
  for (const { size, at, stops } of [...POOLS].reverse())
    out = mix(out, hi, alphaAt(stops, Math.hypot((x - at[0]) / size[0], (y - at[1]) / size[1])));
  return out;
}

/* ---- The light of a title's own picture ---- */

export const SMALL = { width: 48, height: 27 };
export const LIGHT = { width: 320, height: 180 };

/** A green room is not wanted: greens go quiet or lean to the sea, and dark yellow leans to amber. */
export function kindHue([L, a, b]: Lab): Lab {
  const chroma = Math.hypot(a, b);
  if (chroma < 0.004) return [L, a, b];
  let hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  let strength = 1;
  if (hue >= 72 && hue < 100) hue = 68 + (hue - 72) * 0.2;
  else if (hue >= 100 && hue < 150) strength = 0.3;
  else if (hue >= 150 && hue < 200) {
    hue = 205 + (hue - 150) * 0.4;
    strength = 0.85;
  }
  const turn = (hue * Math.PI) / 180;
  return [L, chroma * strength * Math.cos(turn), chroma * strength * Math.sin(turn)];
}

/** Three passes of a moving average come out as soft as a real blur, and work in every browser. */
function blur(field: Float32Array, w: number, h: number, radius: number): Float32Array {
  let from = field;
  for (let pass = 0; pass < 6; pass++) {
    const across = pass % 2 === 0;
    const [n, lines] = across ? [w, h] : [h, w];
    const at = (i: number, line: number) => (across ? line * w + i : i * w + line) * 3;
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line++)
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let i = -radius; i <= radius; i++) sum += from[at(clamp(i, 0, n - 1), line) + c];
        for (let i = 0; i < n; i++) {
          to[at(i, line) + c] = sum / (radius * 2 + 1);
          sum += from[at(clamp(i + radius + 1, 0, n - 1), line) + c];
          sum -= from[at(clamp(i - radius, 0, n - 1), line) + c];
        }
      }
    from = to;
  }
  return from;
}

/** How strong the picture is over the theme's own light, at the top and at the bottom. */
const WEIGHT = [0.95, 0.66] as const;
const MOST_CHROMA = { dark: 0.078, light: 0.042 };
/** Orange and yellow turn to mud sooner than red and blue do. */
const WARM_SHARE = 0.72;

/**
 * A title page's whole background out of its picture (SMALL, four numbers a dot): the picture's
 * colours where the picture has them, over the theme's own light. LIGHT in size, no see-through.
 */
export function pictureLight(picture: ArrayLike<number>, tones: Tones, limit?: number): Uint8ClampedArray {
  const { width: w, height: h } = SMALL;
  const lab = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++)
    lab.set(kindHue(toLab([picture[i * 4], picture[i * 4 + 1], picture[i * 4 + 2]])), i * 3);
  const [near, far] = [blur(lab, w, h, 3), blur(lab, w, h, 8)];
  let [low, high, strongest] = [1, 0, 0];
  for (let i = 0; i < near.length; i += 3) {
    for (let c = 0; c < 3; c++) near[i + c] = near[i + c] * 0.6 + far[i + c] * 0.4;
    low = Math.min(low, near[i]);
    high = Math.max(high, near[i]);
    strongest = Math.max(strongest, Math.hypot(near[i + 1], near[i + 2]));
  }
  const { light, hi, mid, lo } = tones;
  const top = light ? MOST_CHROMA.light : MOST_CHROMA.dark;
  // A pale picture is helped along; one without colour stays without.
  const boost = clamp((top * 0.95) / Math.max(strongest, 0.001), light ? 0.6 : 1, 1.8);
  const span = Math.max(high - low, 0.12);
  const [dark, bright] = light ? [lo[0], Math.min(hi[0], 0.975)] : [mid[0] * 0.9, hi[0] + 0.012];
  const [W, H] = [LIGHT.width, LIGHT.height];
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const fy = clamp(v * h - 0.5, 0, h - 1);
    const y0 = Math.min(Math.floor(fy), h - 2);
    const weight = WEIGHT[0] + (WEIGHT[1] - WEIGHT[0]) * v * v * (3 - 2 * v);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const fx = clamp(u * w - 0.5, 0, w - 1);
      const x0 = Math.min(Math.floor(fx), w - 2);
      const p = (y0 * w + x0) * 3;
      const [tx, ty] = [fx - x0, fy - y0];
      const dot = (c: number) =>
        (near[p + c] * (1 - tx) + near[p + 3 + c] * tx) * (1 - ty) +
        (near[p + w * 3 + c] * (1 - tx) + near[p + w * 3 + 3 + c] * tx) * ty;
      const [L, a, b] = [dot(0), dot(1) * boost, dot(2) * boost];
      const chroma = Math.hypot(a, b);
      const amber = clamp(b / Math.max(chroma, 0.001), 0, 1);
      const most = top * (1 - (1 - WARM_SHARE) * amber);
      const lit = dark + (bright - dark) * clamp((L - low) / span, 0, 1);
      // The darker, the less colour: a deep tone at full strength looks like ink.
      const room = light ? most : most * clamp(0.25 + lit * 2.2, 0, 1);
      const keep = chroma > room ? room / chroma : 1;
      const own: Lab = [lit, a * keep, b * keep];
      const mixed = mix(themeLightAt(tones, u, v), own, weight);
      const safe =
        limit === undefined ? mixed[0] : light ? Math.max(mixed[0], limit) : Math.min(mixed[0], limit);
      const rgb = toRgb([safe, mixed[1], mixed[2]]);
      // A hair of unevenness, always the same: soft light would show as steps otherwise.
      const noise = (Math.imul(Math.imul(x + 1, 374761393) ^ (y * 668265263), 1274126177) >>> 0) / 2 ** 32 - 0.5;
      const i = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) out[i + c] = Math.round(rgb[c] + noise);
      out[i + 3] = 255;
    }
  }
  return out;
}
