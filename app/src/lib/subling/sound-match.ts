/**
 * Lines Subling's subtitles up with what is said. Pure: given the lines as they are shown and the
 * words heard in the same stretch of sound (both in video seconds), it finds how far off the lines
 * are, and whether they slowly drift (a subtitle timed for another frame rate). `SoundTimeline`
 * keeps what several checks found and gives the speed and delay to set.
 *
 * The same method is in apple/Shared/Subling/SoundMatch.swift; keep both alike.
 */

export type Timed = { text: string; start: number; end: number };
export type Span = { start: number; end: number };

/** A line as shown (`from`) and when it was heard (`to`). */
export type MatchPoint = { from: number; to: number; weight: number };

export type WindowFit = {
  method: "words" | "talking";
  /** Lines move by this much at `center`… */
  shift: number;
  center: number;
  /** …and run this much faster than they are shown now (1: no drift). */
  speed: number;
  /** How many words (or how well the talking) agreed. */
  strength: number;
  points: MatchPoint[];
};

/** Shown = speed × written + delay (mpv's sub-speed and sub-delay). */
export type Timing = { speed: number; delay: number };

/** Common frame-rate mix-ups: a subtitle timed for one rate played at another. */
export const FRAME_SPEEDS = [25 / 23.976, 23.976 / 25, 25 / 24, 24 / 25, 24 / 23.976, 23.976 / 24];

const MAX_SHIFT = 30;
const VOTE = 0.5;
const STEP = 0.1;
/** A change smaller than this is not worth a jump of the lines. */
export const SMALLEST_CHANGE = 0.15;

// ------------------------------------------------------------------ words

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/u;

/** Words worth matching: 3+ letters, or pairs of characters for Chinese, Japanese and Korean. */
export function pieces(text: string): string[] {
  const clean = text
    .replace(/<[^>]+>|\{[^}]*\}|\[[^\]]*\]|\([^)]*\)/g, " ")
    .normalize("NFC")
    .toLowerCase()
    .replace(/['’`]/g, "");
  const out: string[] = [];
  for (const part of clean.split(/[^\p{L}\p{N}]+/u)) {
    if (!part) continue;
    if (CJK.test(part)) {
      const chars = [...part];
      for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
    } else if ([...part].length >= 3) out.push(part);
  }
  return out;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function weightedMedian(values: Array<{ value: number; weight: number }>): number {
  const sorted = [...values].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((sum, v) => sum + v.weight, 0);
  let seen = 0;
  for (const v of sorted) {
    seen += v.weight;
    if (seen >= total / 2) return v.value;
  }
  return sorted[sorted.length - 1]?.value ?? 0;
}

type Pair = { line: number; at: number; heard: number; first: boolean };

/** Every word of a line paired with each time that word was heard nearby. */
function pairs(lines: Timed[], words: Timed[]): Pair[] {
  const said = new Map<string, number[]>();
  for (const word of words) {
    const parts = pieces(word.text);
    const length = Math.max(0.2, word.end - word.start);
    parts.forEach((part, i) => {
      const at = word.start + (length * i) / Math.max(1, parts.length);
      const list = said.get(part);
      if (list) list.push(at);
      else said.set(part, [at]);
    });
  }
  const out: Pair[] = [];
  lines.forEach((line, index) => {
    const parts = pieces(line.text);
    const total = Math.max(
      1,
      parts.reduce((sum, p) => sum + p.length, 0),
    );
    let before = 0;
    parts.forEach((part, place) => {
      // Speech fills most of a line's time; a word's place in the text says roughly when.
      const at = line.start + ((line.end - line.start) * 0.85 * before) / total;
      before += part.length;
      for (const heard of said.get(part) ?? [])
        if (Math.abs(heard - at) <= MAX_SHIFT)
          out.push({ line: index, at, heard, first: place === 0 });
    });
  });
  return out;
}

type Vote = { shift: number; count: number; other: number; lines: number; inliers: Pair[] };

/** The shift most pairs agree on, after running the lines at `speed` around `center`. */
function vote(found: Pair[], speed: number, center: number): Vote | null {
  if (!found.length) return null;
  const moved = found
    .map((p) => ({ p, d: p.heard - (center + speed * (p.at - center)) }))
    .sort((a, b) => a.d - b.d);
  const tries: Array<{ shift: number; count: number }> = [];
  let low = 0;
  let high = 0;
  for (let shift = -MAX_SHIFT; shift <= MAX_SHIFT + 1e-9; shift += STEP) {
    while (low < moved.length && moved[low].d < shift - VOTE) low++;
    while (high < moved.length && moved[high].d <= shift + VOTE) high++;
    tries.push({ shift, count: high - low });
  }
  let best = tries[0];
  for (const t of tries) if (t.count > best.count) best = t;
  // Many neighbouring tries share the top count: take the middle of that plateau.
  const top = tries.filter((t) => t.count === best.count && Math.abs(t.shift - best.shift) <= 1);
  const shift0 = median(top.map((t) => t.shift));
  const other = Math.max(
    0,
    ...tries.filter((t) => Math.abs(t.shift - shift0) > 2).map((t) => t.count),
  );
  const near = moved.filter((m) => Math.abs(m.d - shift0) < VOTE);
  // A line's first word is where its time is known best.
  const firsts = near.filter((m) => m.p.first);
  return {
    shift: median((firsts.length >= 4 ? firsts : near).map((m) => m.d)),
    count: near.length,
    other,
    lines: new Set(near.map((m) => m.p.line)).size,
    inliers: near.map((m) => m.p),
  };
}

function clear(v: Vote | null): v is Vote {
  return !!v && v.count >= 8 && v.count >= v.other * 1.7 && v.lines >= 4;
}

/** Same language: the same words are in the lines and in the speech. */
export function fitByWords(lines: Timed[], words: Timed[]): WindowFit | null {
  if (lines.length < 4 || words.length < 12) return null;
  const found = pairs(lines, words);
  const center = median(lines.map((l) => l.start));
  const plain = vote(found, 1, center);
  let best: { speed: number; v: Vote } | null = clear(plain) ? { speed: 1, v: plain } : null;
  for (const speed of FRAME_SPEEDS) {
    const v = vote(found, speed, center);
    if (!clear(v)) continue;
    // Another speed has to fit clearly better than none at all.
    const bar = Math.max(best?.v.count ?? 0, plain?.count ?? 0) * 1.25;
    if (v.count >= bar) best = { speed, v };
  }
  if (!best) return null;
  const { speed, v } = best;
  const byLine = new Map<number, number[]>();
  for (const p of v.inliers) {
    const d = p.heard - (center + speed * (p.at - center));
    const list = byLine.get(p.line);
    if (list) list.push(d);
    else byLine.set(p.line, [d]);
  }
  const points: MatchPoint[] = [...byLine].map(([index, ds]) => {
    const from = lines[index].start;
    return { from, to: center + speed * (from - center) + median(ds), weight: 1 };
  });
  // The first words set each line's own time where they were heard.
  for (const p of v.inliers) {
    if (!p.first) continue;
    const point = points.find((q) => q.from === lines[p.line].start);
    if (point) point.to = p.heard;
  }
  return { method: "words", shift: v.shift, center, speed, strength: v.count, points };
}

/**
 * Another language (or only "someone talks" known): lines are up while someone talks and gone in
 * the pauses. Gives a shift, never a speed.
 */
export function fitByTalking(
  lines: Timed[],
  talk: Span[],
  from: number,
  to: number,
): WindowFit | null {
  if (lines.length < 10 || to - from < 60) return null;
  const first = lines[0].start;
  const last = lines[lines.length - 1].end;
  if (last - first < 45) return null;
  const step = STEP;
  const heard = new Float64Array(Math.floor((to - from) / step) + 1);
  for (const span of talk) {
    const a = Math.max(0, Math.floor((span.start - from) / step));
    const b = Math.min(
      heard.length - 1,
      Math.floor((Math.max(span.end, span.start + 0.2) - from) / step),
    );
    for (let i = a; i <= b; i++) heard[i] = 1;
  }
  const shown = new Float64Array(Math.floor((last - first) / step) + 1);
  for (const line of lines) {
    const a = Math.max(0, Math.floor((line.start - first) / step));
    const b = Math.min(shown.length - 1, Math.floor((line.end - first) / step));
    for (let i = a; i <= b; i++) shown[i] = 1;
  }
  const fit = (shift: number): number => {
    const offset = Math.round((first + shift - from) / step);
    const low = Math.max(0, -offset);
    const high = Math.min(shown.length, heard.length - offset);
    if (high - low < 45 / step) return -1;
    let n = 0,
      x = 0,
      y = 0,
      xy = 0;
    for (let i = low; i < high; i++) {
      const s = shown[i],
        h = heard[i + offset];
      n++;
      x += s;
      y += h;
      xy += s * h;
    }
    const spread = Math.sqrt(x * (n - x) * y * (n - y));
    return spread > 0 ? (n * xy - x * y) / spread : -1;
  };
  const tries: Array<{ shift: number; fit: number }> = [];
  for (let shift = -20; shift <= 20 + 1e-9; shift += step) tries.push({ shift, fit: fit(shift) });
  let best = tries[0];
  for (const t of tries) if (t.fit > best.fit) best = t;
  if (best.fit < 0.45) return null;
  const other = Math.max(
    -1,
    ...tries.filter((t) => Math.abs(t.shift - best.shift) > 1.5).map((t) => t.fit),
  );
  if (best.fit - other < 0.12) return null;
  const shift = Math.round(best.shift * 100) / 100;
  // Talking says less about each line than words do.
  const points = lines.map((l) => ({ from: l.start, to: l.start + shift, weight: 0.4 }));
  return {
    method: "talking",
    shift,
    center: median(lines.map((l) => l.start)),
    speed: 1,
    strength: best.fit,
    points,
  };
}

/** Where words were heard, as spans of talking. */
export function talkingOf(words: Timed[]): Span[] {
  return words.map((w) => ({ start: w.start, end: Math.max(w.end, w.start + 0.2) }));
}

/** Words first; the talking when the words don't settle it. */
export function fitWindow(
  lines: Timed[],
  words: Timed[],
  from: number,
  to: number,
): WindowFit | null {
  const shown = lines
    .filter((l) => l.text.trim() && l.end > l.start)
    .sort((a, b) => a.start - b.start);
  return fitByWords(shown, words) ?? fitByTalking(shown, talkingOf(words), from, to);
}

// ------------------------------------------------------------------ timeline

/** Points older (in the film) than this count half as much: a cut in the film can move the lines. */
const HALF_LIFE = 20 * 60;
const FIT = 0.4;
const MIN_SCORE = 3;
const FREE_SPEED_SPAN = 15 * 60;

/**
 * What several checks found, in the subtitle's own times, so each new check refines the last.
 * `applied` is the timing set on the player now.
 */
export class SoundTimeline {
  applied: Timing = { speed: 1, delay: 0 };
  private points: Array<{ written: number; heard: number; weight: number }> = [];
  private speeds = new Set<number>();
  checks = 0;

  constructor(start?: Timing) {
    if (start) this.applied = { ...start };
  }

  reset(start: Timing = { speed: 1, delay: 0 }): void {
    this.applied = { ...start };
    this.points = [];
    this.speeds.clear();
    this.checks = 0;
  }

  /** A window's result, measured while `applied` was set. */
  add(fit: WindowFit): void {
    const { speed, delay } = this.applied;
    for (const p of fit.points)
      this.points.push({ written: (p.from - delay) / speed, heard: p.to, weight: p.weight });
    if (Math.abs(fit.speed - 1) > 1e-6) this.speeds.add(fit.speed * speed);
    this.checks++;
  }

  /** The timing to set for watching around `now` (video seconds); null: keep what is set. */
  solve(now: number): Timing | null {
    if (!this.points.length) return null;
    const cur = this.applied;
    const nowWritten = (now - cur.delay) / cur.speed;
    const pts = this.points.map((p) => ({
      ...p,
      weight: p.weight * Math.pow(0.5, Math.abs(p.written - nowWritten) / HALF_LIFE),
    }));
    const candidates = new Set<number>([cur.speed, 1, ...this.speeds]);
    const written = pts.map((p) => p.written);
    if (Math.max(...written) - Math.min(...written) >= FREE_SPEED_SPAN) {
      const free = leastSquaresSlope(pts);
      if (free && free > 0.95 && free < 1.05) candidates.add(free);
    }
    const score = (speed: number) => {
      const delay = weightedMedian(
        pts.map((p) => ({ value: p.heard - speed * p.written, weight: p.weight })),
      );
      const total = pts.reduce(
        (sum, p) => sum + (Math.abs(p.heard - (speed * p.written + delay)) < FIT ? p.weight : 0),
        0,
      );
      return { speed, delay, total };
    };
    const kept = score(cur.speed);
    let best = kept;
    for (const speed of candidates) {
      const s = score(speed);
      if (s.total > best.total * 1.15) best = s;
    }
    if (best.total < MIN_SCORE) return null;
    // Refine the delay with the points that fit.
    const fits = pts.filter((p) => Math.abs(p.heard - (best.speed * p.written + best.delay)) < FIT);
    const delay = weightedMedian(
      fits.map((p) => ({ value: p.heard - best.speed * p.written, weight: p.weight })),
    );
    const next = { speed: best.speed, delay: Math.round(delay * 1000) / 1000 };
    const change = Math.abs(next.speed * nowWritten + next.delay - now);
    const later = Math.abs(
      next.speed * (nowWritten + 600) + next.delay - (cur.speed * (nowWritten + 600) + cur.delay),
    );
    if (change < SMALLEST_CHANGE && later < SMALLEST_CHANGE) return null;
    return next;
  }
}

function leastSquaresSlope(
  pts: Array<{ written: number; heard: number; weight: number }>,
): number | null {
  let w = 0,
    x = 0,
    y = 0;
  for (const p of pts) {
    w += p.weight;
    x += p.weight * p.written;
    y += p.weight * p.heard;
  }
  if (!w) return null;
  const mx = x / w,
    my = y / w;
  let sxy = 0,
    sxx = 0;
  for (const p of pts) {
    sxy += p.weight * (p.written - mx) * (p.heard - my);
    sxx += p.weight * (p.written - mx) ** 2;
  }
  return sxx > 0 ? sxy / sxx : null;
}

/** A line's time as shown with `timing`, from its written time. */
export function shownAt(written: number, timing: Timing): number {
  return timing.speed * written + timing.delay;
}
