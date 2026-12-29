/**
 * Rain, a fire and a cafe, worked out as numbers instead of played from a recording. Each is two
 * loops of different lengths, one that is always there and one with the single drops, crackles
 * and cups, so together they take many minutes to repeat.
 */
export const READING_SOUNDS = ["rain", "fire", "cafe"] as const;
export type ReadingSound = (typeof READING_SOUNDS)[number];
/** Left and right. */
export type Layer = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

export const SOUND_RATE = 32_000;
const BED_SECONDS = 19;
const DETAIL_SECONDS = 31;
/** The end of a loop runs over into its start. */
const SEAM_SECONDS = 1.5;

type Random = () => number;
type Filter = (value: number) => number;

function randomFrom(seed: number): Random {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lowPass(pitch: number, rate = SOUND_RATE): Filter {
  const k = 1 - Math.exp((-2 * Math.PI * pitch) / rate);
  let held = 0;
  return (value) => (held += (value - held) * k);
}

function highPass(pitch: number): Filter {
  const low = lowPass(pitch);
  return (value) => value - low(value);
}

/** Lets through what is near one pitch. `tune` moves it while it runs. */
function ring(pitch: number, width: number, rate = SOUND_RATE) {
  let a = 0;
  let b = 0;
  let level = 0;
  let last = 0;
  let before = 0;
  const tune = (to: number) => {
    const r = Math.exp((-Math.PI * width) / rate);
    a = 2 * r * Math.cos((2 * Math.PI * to) / rate);
    b = -r * r;
    level = 1 - r;
  };
  tune(pitch);
  const run: Filter = (value) => {
    const next = value * level + a * last + b * before;
    before = last;
    return (last = next);
  };
  return { run, tune };
}

/** One ear's endless sound, made a little too long so that its end can flow into its start. */
function loop(seconds: number, next: (at: number) => number): Float32Array<ArrayBuffer> {
  const length = Math.round(seconds * SOUND_RATE);
  const seam = Math.round(SEAM_SECONDS * SOUND_RATE);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) out[i] = next(i);
  for (let i = 0; i < seam; i += 1) {
    const turn = (i / seam) * (Math.PI / 2);
    out[i] = out[i] * Math.sin(turn) + next(length + i) * Math.cos(turn);
  }
  return out;
}

/** Slow and never even, like wind. Comes round exactly with its loop. */
function swell(random: Random, seconds: number, depth: number) {
  const waves = [2, 3, 5, 7].map((turns) => ({
    step: (2 * Math.PI * turns) / (seconds * SOUND_RATE),
    from: random() * 2 * Math.PI,
  }));
  return (at: number) => {
    let sum = 0;
    for (const wave of waves) sum += Math.sin(at * wave.step + wave.from);
    return 1 + (depth * sum) / waves.length;
  };
}

function blank(seconds: number): Layer {
  const length = Math.round(seconds * SOUND_RATE);
  return [new Float32Array(length), new Float32Array(length)];
}

/** Adds one short sound at a place, running on at the start if the loop ends first. */
function put(
  layer: Layer,
  second: number,
  side: number,
  seconds: number,
  shape: (time: number) => number,
) {
  const [left, right] = layer;
  const from = Math.floor(second * SOUND_RATE);
  const length = Math.floor(seconds * SOUND_RATE);
  const l = Math.cos((side * Math.PI) / 2);
  const r = Math.sin((side * Math.PI) / 2);
  for (let i = 0; i < length; i += 1) {
    const value = shape(i / SOUND_RATE);
    const at = (from + i) % left.length;
    left[at] += value * l;
    right[at] += value * r;
  }
}

/** Set to a loudness, with the rare loud moment rounded off. */
function level(layer: Layer, wanted: number, most: number): Layer {
  let power = 0;
  for (const part of layer) for (const v of part) power += v * v;
  const by = wanted / Math.sqrt(power / (layer[0].length * 2) || 1);
  for (const part of layer)
    for (let i = 0; i < part.length; i += 1) part[i] = most * Math.tanh((part[i] * by) / most);
  return layer;
}

function rain(random: Random): Layer[] {
  const wind = swell(random, BED_SECONDS, 0.28);
  const bed = [0, 1].map(() => {
    const thin = highPass(500);
    const soft = lowPass(6_500);
    const softer = lowPass(9_000);
    const far = lowPass(260);
    return loop(BED_SECONDS, (at) => {
      const white = random() * 2 - 1;
      return (softer(soft(thin(white))) + far(white) * 0.9) * wind(at);
    });
  }) as Layer;

  const drops = blank(DETAIL_SECONDS);
  for (let i = 0; i < DETAIL_SECONDS * 26; i += 1) {
    const pitch = 700 + random() ** 2 * 3_400;
    const fall = 0.002 + random() * 0.006;
    const loud = random() ** 4;
    put(drops, random() * DETAIL_SECONDS, random(), fall * 7, (time) => {
      // A drop's pitch rises a little as its bubble closes.
      const turn = 2 * Math.PI * pitch * (time + time * time * 9);
      return loud * Math.sin(turn) * Math.exp(-time / fall) * Math.min(1, time / 0.0006);
    });
  }
  return [level(bed, 0.05, 0.3), level(drops, 0.011, 0.14)];
}

function fire(random: Random): Layer[] {
  const breath = swell(random, BED_SECONDS, 0.4);
  const bed = [0, 1].map(() => {
    const deep = lowPass(150);
    const deeper = lowPass(320);
    const thin = highPass(35);
    const flicker = lowPass(7);
    const air = highPass(1_800);
    const soft = lowPass(4_500);
    return loop(BED_SECONDS, (at) => {
      const white = random() * 2 - 1;
      const flutter = 1 + flicker(random() * 2 - 1) * 14;
      return (thin(deeper(deep(white))) * flutter + soft(air(white)) * 0.022) * breath(at);
    });
  }) as Layer;

  const crackles = blank(DETAIL_SECONDS);
  const crack = (second: number, loud: number, side: number) => {
    const body = ring(700 + random() * 2_600, 500 + random() * 1_500);
    const fall = 0.0012 + random() * 0.004;
    put(crackles, second, side, fall * 9, (time) => {
      return loud * body.run((random() * 2 - 1) * Math.exp(-time / fall)) * 6;
    });
  };
  for (let second = 0; second < DETAIL_SECONDS; second += -Math.log(1 - random()) * 0.32) {
    const side = 0.25 + random() * 0.5;
    const loud = 0.06 + random() ** 3;
    // Wood cracks in small runs.
    const run = random() < 0.35 ? 2 + Math.floor(random() * 6) : 1;
    for (let i = 0; i < run; i += 1)
      crack(second + i * (0.012 + random() * 0.05), loud * (0.4 + random() * 0.6), side);
  }
  return [level(bed, 0.045, 0.28), level(crackles, 0.012, 0.18)];
}

// Where the mouth rings for a few vowels.
const VOWELS = [
  [730, 1_090],
  [530, 1_840],
  [390, 1_990],
  [570, 840],
  [440, 1_020],
  [490, 1_350],
  [640, 1_190],
];

/** Voices across a room have nothing high in them, so half the numbers will do. */
const VOICE_RATE = SOUND_RATE / 2;
/** How far the mouth is open through a syllable. */
const OPEN = Float32Array.from({ length: 257 }, (_, i) => Math.sin((Math.PI * i) / 256) ** 0.7);

/** Somebody talking at another table: the tune and beat of speech, with no words in it. */
function talker(random: Random) {
  const pitch = random() < 0.5 ? 95 + random() * 45 : 165 + random() * 65;
  const near = 0.35 + random() * 0.65;
  const first = ring(500, 130, VOICE_RATE);
  const second = ring(1_300, 200, VOICE_RATE);
  let phase = random();
  let left = Math.floor(random() * 3 * VOICE_RATE);
  let length = left;
  let speaking = false;
  let syllables = 0;
  let tune = pitch;
  let loud = 0;
  let from = VOWELS[0];
  let to = VOWELS[1];
  return () => {
    if (left <= 0) {
      if (syllables <= 0) {
        syllables = 4 + Math.floor(random() * 14);
        speaking = !speaking;
        // About as long quiet as talking, as when two take turns.
        if (!speaking) {
          syllables = 0;
          left = length = Math.floor((0.5 + random() * 2.6) * VOICE_RATE);
        }
      }
      if (speaking) {
        syllables -= 1;
        left = length = Math.floor((0.11 + random() * 0.16) * VOICE_RATE);
        tune = pitch * (0.86 + random() * 0.3 + Math.min(6, syllables) * 0.012);
        loud = 0.45 + random() * 0.55;
        from = to;
        to = VOWELS[Math.floor(random() * VOWELS.length)];
      }
    }
    const through = 1 - left / length;
    left -= 1;
    if (left % 32 === 0) {
      first.tune(from[0] + (to[0] - from[0]) * through);
      second.tune(from[1] + (to[1] - from[1]) * through);
    }
    phase += tune / VOICE_RATE;
    if (phase >= 1) phase -= 1;
    const open = speaking ? loud * OPEN[(through * 256) | 0] : 0;
    const breath = (phase * 2 - 1) * open;
    return (first.run(breath) + second.run(breath) * 0.6) * near;
  };
}

/** The room gives every sound back a few times, softer and darker. */
function room(delays: number[]): Filter {
  const walls = delays.map((ms) => ({
    kept: new Float32Array(Math.round((ms / 1000) * SOUND_RATE)),
    at: 0,
    dark: lowPass(2_200),
  }));
  return (value) => {
    let back = 0;
    for (const wall of walls) {
      const heard = wall.kept[wall.at];
      wall.kept[wall.at] = value + wall.dark(heard) * 0.7;
      wall.at = (wall.at + 1) % wall.kept.length;
      back += heard;
    }
    return back / walls.length;
  };
}

function cafe(random: Random): Layer[] {
  const people = Array.from({ length: 11 }, () => ({ talk: talker(random), side: random() }));
  const length = Math.round((BED_SECONDS + SEAM_SECONDS) * VOICE_RATE) + 2;
  const dry: Layer = [new Float32Array(length), new Float32Array(length)];
  for (const { talk, side } of people) {
    const l = Math.cos((side * Math.PI) / 2);
    const r = Math.sin((side * Math.PI) / 2);
    for (let i = 0; i < length; i += 1) {
      const said = talk();
      dry[0][i] += said * l;
      dry[1][i] += said * r;
    }
  }
  const delays = [
    [41, 53, 67, 79],
    [43, 57, 63, 83],
  ];
  const bed = dry.map((part, side) => {
    const walls = room(delays[side]);
    const far = lowPass(1_500);
    const farther = lowPass(2_400);
    const thin = highPass(130);
    const hum = lowPass(170);
    return loop(BED_SECONDS, (at) => {
      const half = at >> 1;
      const said = at % 2 ? (part[half] + part[half + 1]) / 2 : part[half];
      const white = random() * 2 - 1;
      return thin(farther(far(said * 0.35 + walls(said)))) + hum(white) * 0.055;
    });
  }) as Layer;

  const cups = blank(DETAIL_SECONDS);
  for (let second = 0; second < DETAIL_SECONDS; second += 0.7 + random() * 3.6) {
    const side = 0.15 + random() * 0.7;
    const pitch = 1_700 + random() * 1_900;
    const loud = 0.3 + random() ** 2 * 0.7;
    const taps = random() < 0.4 ? 2 : 1;
    const tones = [1, 1.52, 2.31, 3.07].map((times) => ({
      step: 2 * Math.PI * pitch * times * (0.98 + random() * 0.04),
      fall: (0.05 + random() * 0.09) / times,
      loud: (0.4 + random() * 0.6) / times,
    }));
    for (let i = 0; i < taps; i += 1)
      put(cups, second + i * (0.07 + random() * 0.12), side, 0.7, (time) => {
        let sum = 0;
        for (const tone of tones)
          sum += tone.loud * Math.sin(time * tone.step) * Math.exp(-time / tone.fall);
        return (loud * sum * Math.min(1, time / 0.0015)) / (1 + i);
      });
  }
  return [level(bed, 0.045, 0.28), level(cups, 0.0045, 0.18)];
}

export function makeSound(kind: ReadingSound): Layer[] {
  const random = randomFrom(20_261_226);
  return kind === "rain" ? rain(random) : kind === "fire" ? fire(random) : cafe(random);
}
