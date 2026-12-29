/**
 * The arithmetic of Subling's flowing lyrics (mac/web/flow.js), kept equal to it on purpose: how far
 * a line is sung, where a long pause is, and the spring the lines glide on.
 */
import type { LyricLine } from "./lyrics";

export type FlowCue = {
  text: string;
  start: number;
  end: number;
  /** [place in the text, start, end or null] */
  words?: [number, number, number | null][];
};
export type FlowKnots = [number, number][];
export type FlowPause = { next: number; from: number; to: number };

const DAMP = 0.78;
const FREQ = 9;
export const GLIDE_MS = 900;
export const STAGGER_MS = 30;
export const FREE_MS = 5000;
/** Where the line being sung sits: its middle, from the top. */
export const AT = 0.45;
const GAP_S = 4;
/** A last line without a next one, or before a pause, is held this long at most. */
const HOLD_S = 7;

const weigh = (ch: string) =>
  /[\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(ch)
    ? 2.2
    : /[\p{L}\p{N}]/u.test(ch)
      ? 1
      : /[,.;:!?…、。，！？؟،]/.test(ch)
        ? 1.6
        : 0.6;
const weight = (text: string) => [...text].reduce((sum, ch) => sum + weigh(ch), 0);

/** Pier's lyric lines as Subling's cues. Empty lines only end the one before them. */
export function flowCues(lines: readonly LyricLine[], offset = 0): FlowCue[] {
  return lines.map((line, i) => {
    const start = line.at + offset;
    const next = lines[i + 1];
    const until = next ? next.at + offset : start + HOLD_S;
    const words: FlowCue["words"] = [];
    let from = 0;
    for (const word of line.words ?? []) {
      const bare = word.text.trim();
      const at = bare ? line.text.indexOf(bare, from) : -1;
      if (at < 0) continue;
      words.push([at, word.at + offset, word.end == null ? null : word.end + offset]);
      from = at + bare.length;
    }
    const last = words.at(-1);
    const sung = last ? (last[2] ?? last[1] + 1) : start + 1.6 + weight(line.text) * 0.17;
    const end = Math.max(start + 0.1, until - sung >= GAP_S ? sung : until);
    return { text: line.text, start, end, words: words.length ? words : undefined };
  });
}

/** Where the singing is: from the word times, or a calm guess by the length of the words. */
export function flowKnots(cue: FlowCue): FlowKnots {
  const { text, words } = cue;
  const out: FlowKnots = [];
  if (!text) return out;
  if (words?.length) {
    if (words[0][0] > 0) out.push([0, cue.start]);
    words.forEach(([p, t], i) => {
      out.push([p, t]);
      const next = words[i + 1];
      const end = words[i][2];
      if (next) out.push([p + text.slice(p, next[0]).trimEnd().length, end ?? next[1]]);
      else {
        const pace = p > words[0][0] ? (t - words[0][1]) / (p - words[0][0]) : 0.1;
        const guess = Math.min(cue.end, t + Math.max(0.35, (text.length - p) * pace * 1.3));
        out.push([text.length, Math.max(t + 0.1, end ?? guess)]);
      }
    });
    return out;
  }
  const takes = Math.min((cue.end - cue.start) * 0.9, 0.8 + weight(text) * 0.17);
  const total = weight(text);
  let sum = 0;
  let at = 0;
  out.push([0, cue.start]);
  for (const ch of text) {
    sum += weigh(ch);
    at += ch.length;
    out.push([at, cue.start + (sum / total) * takes]);
  }
  return out;
}

/** How many letters are sung at `t`. */
export function flowCharAt(knots: FlowKnots, t: number): number {
  let i = knots.length - 1;
  while (i >= 0 && knots[i][1] > t) i--;
  if (i < 0) return 0;
  const a = knots[i];
  const b = knots[i + 1];
  return b && b[1] > a[1] ? a[0] + ((b[0] - a[0]) * (t - a[1])) / (b[1] - a[1]) : a[0];
}

/** The line to stand at: the last one that began, or -1 before the first. */
export function flowStanding(cues: readonly FlowCue[], t: number): number {
  let k = -1;
  for (let i = 0; i < cues.length && cues[i].start <= t; i++) if (cues[i].text.trim()) k = i;
  return k;
}

/** The long pause at `t`: before the first line, or between two. */
export function flowPause(cues: readonly FlowCue[], t: number): FlowPause | null {
  let from = 0;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (!cue.text.trim()) continue;
    if (cue.start > t)
      return t >= from && cue.start - from >= GAP_S ? { next: i, from, to: cue.start } : null;
    from = Math.max(from, cue.end);
  }
  return null;
}

/** A spring let go `d` away from its place at `v` a second: where it is after `ms`, and how fast. */
export function flowSpring(d: number, v: number, ms: number): [number, number] {
  const s = ms / 1000;
  const a = DAMP * FREQ;
  const w = FREQ * Math.sqrt(1 - DAMP * DAMP);
  const b = (v + a * d) / w;
  const e = Math.exp(-a * s);
  const x = e * (d * Math.cos(w * s) + b * Math.sin(w * s));
  return [x, e * (b * w * Math.cos(w * s) - d * w * Math.sin(w * s)) - a * x];
}

export type FlowUnit = { text: string; from: number; to: number; word: boolean };

/** The parts of a line that fill one after the other: its words, and the marks between them. */
export function flowUnits(text: string): FlowUnit[] {
  const out: FlowUnit[] = [];
  const add = (part: string, from: number, word: boolean) => {
    if (part.trim()) out.push({ text: part, from, to: from + part.length, word });
    else if (part) out.push({ text: part, from, to: from, word: false });
  };
  if (typeof Intl.Segmenter === "function") {
    for (const s of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text))
      add(s.segment, s.index, !!s.isWordLike);
    return out;
  }
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}'’-]+|\s+|[^\p{L}\p{M}\p{N}\s]+/gu))
    add(m[0], m.index, /[\p{L}\p{N}]/u.test(m[0]));
  return out;
}

export const flowRtl = (text: string) => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(text);
