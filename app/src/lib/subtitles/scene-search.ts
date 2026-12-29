import type { SubCue } from "./parser";

/** Where a moment was found: one line, or a few that belong together. */
export type SceneHit = {
  start: number;
  end: number;
  /** Where its last line starts. */
  last: number;
  text: string;
  score: number;
};

export type SceneResult = {
  hits: SceneHit[];
  /** All that matched, also those past the limit. */
  total: number;
  /** No line has enough of the words: these are only the nearest. */
  loose: boolean;
};

type Word = { word: string; from: number; to: number; run: boolean };

export type SceneIndex = {
  cues: SubCue[];
  /** Folded word → the lines it is in. */
  words: Map<string, number[]>;
  /** Writing without spaces, per line. Only lines that have some. */
  runs: Map<number, string>;
  folded: string[];
};

type Term = { word: string; run: boolean };

// Scripts that write no spaces between words.
const RUN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]/u;
const RUN_PART =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]+/gu;
// Harakat, niqqud and Latin accents may go; the marks of Hindi or Thai are vowels and stay.
const MARKS = /[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670\u0640]/g;
const WORD = /[\p{L}\p{N}\p{M}]+(?:['’ʼ`][\p{L}\p{N}\p{M}]+)*/gu;
const HANGUL = /\p{Script=Hangul}/u;

const LETTERS: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
  ς: "σ",
  ة: "ه",
  ى: "ي",
  "’": "",
  "'": "",
  "`": "",
  ʼ: "",
};

export function foldText(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(MARKS, "")
    .normalize("NFC")
    .replace(/[ßæœøłđðþıςةى’'`ʼ]/g, (letter) => LETTERS[letter])
    .replace(/[\u30a1-\u30f6]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));
}

const IRREGULAR = [
  "go goes went gone going",
  "run runs ran running",
  "come comes came coming",
  "see sees saw seen",
  "say says said",
  "tell tells told",
  "take takes took taken",
  "give gives gave given",
  "get gets got gotten getting",
  "know knows knew known",
  "think thinks thought",
  "leave leaves left leaving",
  "find finds found",
  "buy buys bought",
  "bring brings brought",
  "catch catches caught",
  "teach teaches taught",
  "make makes made making",
  "break breaks broke broken",
  "speak speaks spoke spoken",
  "steal steals stole stolen",
  "write writes wrote written",
  "drive drives drove driven",
  "eat eats ate eaten",
  "fall falls fell fallen",
  "feel feels felt",
  "keep keeps kept",
  "sleep sleeps slept",
  "lose loses lost losing",
  "meet meets met meeting",
  "sit sits sat sitting",
  "stand stands stood",
  "swim swims swam swum",
  "sing sings sang sung",
  "drink drinks drank drunk",
  "begin begins began begun",
  "die dies died dying dead death",
  "lie lies lied lying",
  "fly flies flew flown",
  "fight fights fought",
  "hide hides hid hidden",
  "choose chooses chose chosen",
  "forget forgets forgot forgotten",
  "wake wakes woke woken",
  "child children",
  "man men",
  "woman women",
  "foot feet",
  "tooth teeth",
  "mouse mice",
  "wife wives",
  "knife knives",
  "life lives",
  "wolf wolves",
];
const FAMILY = new Map<string, number>();
IRREGULAR.forEach((line, id) => line.split(" ").forEach((word) => FAMILY.set(word, id)));

function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  for (const match of text.matchAll(WORD)) {
    const at = match.index;
    if (!RUN.test(match[0])) {
      out.push({ word: foldText(match[0]), from: at, to: at + match[0].length, run: false });
      continue;
    }
    // "Pier で待つ" and "3人": the spaceless parts apart from the rest.
    let from = 0;
    const plain = (to: number) => {
      const part = match[0].slice(from, to);
      if (part) out.push({ word: foldText(part), from: at + from, to: at + to, run: false });
    };
    for (const run of match[0].matchAll(RUN_PART)) {
      plain(run.index);
      from = run.index + run[0].length;
      out.push({ word: foldText(run[0]), from: at + run.index, to: at + from, run: true });
    }
    plain(match[0].length);
  }
  return out.filter((one) => one.word);
}

export function buildSceneIndex(source: readonly SubCue[]): SceneIndex {
  const cues: SubCue[] = [];
  const seen = new Set<string>();
  for (const cue of source) {
    if (!cue.text.trim() || !Number.isFinite(cue.start)) continue;
    // .ass effects draw one line many times over.
    const key = `${Math.round(cue.start)}|${cue.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cues.push(cue);
  }
  const words = new Map<string, number[]>();
  const runs = new Map<number, string>();
  const folded: string[] = [];
  cues.forEach((cue, line) => {
    const own = wordsOf(cue.text);
    folded.push(own.map((one) => one.word).join(" "));
    for (const { word, run } of own) {
      if (run) {
        runs.set(line, (runs.get(line) ?? "") + word);
        continue;
      }
      const lines = words.get(word);
      if (!lines) words.set(word, [line]);
      else if (lines[lines.length - 1] !== line) lines.push(line);
    }
  });
  return { cues, words, runs, folded };
}

/** Optimal string alignment distance, given up past `most`. */
function typos(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(
        last[j] + 1,
        row[j - 1] + 1,
        last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        cost = Math.min(cost, before[j - 2] + 1);
      row.push(cost);
      if (cost < least) least = cost;
    }
    if (least > most) return most + 1;
    before = last;
    last = row;
  }
  return last[b.length];
}

const ARABIC_FRONT = /^(?:وال|بال|كال|فال|لل|ال)(?=.{3})/;

/** How well a word of the subtitles answers a word that was typed, 0 to 1. */
function likeness(typed: string, word: string): number {
  if (typed === word) return 1;
  const family = FAMILY.get(typed);
  if (family !== undefined && FAMILY.get(word) === family) return 0.9;
  if (/^[\u0600-\u06ff]/.test(typed)) {
    const a = typed.replace(ARABIC_FRONT, "");
    const b = word.replace(ARABIC_FRONT, "");
    if (a !== typed || b !== word) return likeness(a, b) * 0.95;
  }
  const hangul = HANGUL.test(typed);
  const shortest = hangul ? 1 : 3;
  // Still typing, or a longer form of it.
  if (typed.length >= (hangul ? 2 : 3) && word.startsWith(typed))
    return word.length - typed.length <= 3 ? 0.88 : 0.75;
  let same = 0;
  const upTo = Math.min(typed.length, word.length);
  while (same < upTo && typed[same] === word[same]) same++;
  const restA = typed.length - same;
  const restB = word.length - same;
  const longest = Math.max(typed.length, word.length);
  // The same stem with another ending: "believed" and "believes", "берег" and "берегу".
  if (same > shortest && restA <= 3 && restB <= 3 && same / longest >= 0.6) return 0.8;
  if (same === 3 && restA <= 1 && restB <= 1 && longest <= 4 && !/^[a-z]+$/.test(typed)) return 0.7;
  if (/^\p{N}+$/u.test(typed)) return 0;
  const allowed = typed.length >= 8 ? 2 : typed.length >= (hangul ? 3 : 4) ? 1 : 0;
  if (allowed === 0) return 0;
  const wrong = typos(typed, word, allowed);
  return wrong > allowed ? 0 : wrong === 1 ? 0.72 : 0.6;
}

/** The same for writing without spaces: all of it, or most pairs of characters. */
function runLikeness(typed: string, run: string): number {
  if (run.includes(typed)) return 1;
  if (typed.length < 3) return 0;
  let found = 0;
  for (let i = 0; i + 1 < typed.length; i++) if (run.includes(typed.slice(i, i + 2))) found++;
  const part = found / (typed.length - 1);
  return part >= 0.6 ? part * 0.8 : 0;
}

function termsOf(query: string): Term[] {
  const terms = new Map<string, Term>();
  for (const { word, run } of wordsOf(query.slice(0, 200))) terms.set(word, { word, run });
  return [...terms.values()].slice(0, 16);
}

/** How each term is answered: line → how well. */
function answers(index: SceneIndex, term: Term): Map<number, number> {
  const found = new Map<number, number>();
  if (term.run) {
    for (const [line, run] of index.runs) {
      const score = runLikeness(term.word, run);
      if (score > 0) found.set(line, score);
    }
    return found;
  }
  for (const [word, lines] of index.words) {
    const score = likeness(term.word, word);
    if (score === 0) continue;
    for (const line of lines) if (score > (found.get(line) ?? 0)) found.set(line, score);
  }
  return found;
}

const ENOUGH = 0.62;
const NEAR = 0.4;
/** Lines this close after each other are one sentence, or one answer. */
const TOGETHER_SEC = 2.5;
const MOST_TOGETHER = 3;

export function searchScenes(
  index: SceneIndex,
  query: string,
  { limit = 50 }: { limit?: number } = {},
): SceneResult {
  const none: SceneResult = { hits: [], total: 0, loose: false };
  const terms = termsOf(query);
  if (terms.length === 0 || index.cues.length === 0) return none;
  const count = index.cues.length;
  const found = terms.map((term) => answers(index, term));
  // A word that is in every second line says little about which moment is meant.
  const weights = found.map((lines) => Math.log(1 + count / Math.max(1, lines.size)) + 0.15);
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  // For the nearest lines, a word nobody says counts half: who describes a scene uses their own.
  const near =
    weights.reduce((sum, weight, i) => sum + weight * (found[i].size > 0 ? 1 : 0.5), 0) / all;
  const phrase = terms.map((term) => term.word).join(" ");

  const touched = new Set<number>();
  for (const lines of found) for (const line of lines.keys()) touched.add(line);

  type Window = { from: number; to: number; score: number };
  const windows: Window[] = [];
  for (const from of touched) {
    const best = found.map((lines) => lines.get(from) ?? 0);
    const value = () => best.reduce((sum, one, i) => sum + one * weights[i], 0) / all;
    const alone = value();
    let score = alone + (terms.length > 1 && index.folded[from].includes(phrase) ? 0.3 : 0);
    let to = from;
    for (let next = from + 1; next < count && next - from < MOST_TOGETHER; next++) {
      if (index.cues[next].start - index.cues[next - 1].end > TOGETHER_SEC) break;
      if (!touched.has(next)) continue;
      found.forEach((lines, i) => (best[i] = Math.max(best[i], lines.get(next) ?? 0)));
      // One line that says it all is better than two that say it together.
      const together = value() - 0.04 * (next - from);
      if (together > score + 0.08) {
        score = together;
        to = next;
      }
    }
    if (score / near >= NEAR) windows.push({ from, to, score });
  }
  const enough = windows.filter((one) => one.score >= ENOUGH);
  const kept = enough.length > 0 ? enough : windows;
  kept.sort((a, b) => b.score - a.score || a.from - b.from);

  const taken = new Set<number>();
  const chosen: Window[] = [];
  for (const one of kept) {
    let free = true;
    for (let line = one.from; line <= one.to; line++) if (taken.has(line)) free = false;
    if (!free) continue;
    for (let line = one.from; line <= one.to; line++) taken.add(line);
    chosen.push(one);
  }
  // As good as each other: in the order they are said.
  const shown = chosen
    .slice(0, limit)
    .sort((a, b) => Math.round(b.score * 8) - Math.round(a.score * 8) || a.from - b.from);
  return {
    hits: shown.map(({ from, to, score }) => ({
      start: index.cues[from].start,
      last: index.cues[to].start,
      end: Math.max(...index.cues.slice(from, to + 1).map((cue) => cue.end)),
      text: index.cues
        .slice(from, to + 1)
        .map((cue) => cue.text.trim())
        .join("\n"),
      score,
    })),
    total: chosen.length,
    loose: enough.length === 0 && chosen.length > 0,
  };
}

/** The parts of a line that answer the query, to be shown stronger. */
export function matchRanges(text: string, query: string): Array<[number, number]> {
  const terms = termsOf(query);
  const out: Array<[number, number]> = [];
  for (const { word, from, to, run } of wordsOf(text)) {
    if (!run) {
      if (terms.some((term) => !term.run && likeness(term.word, word) > 0)) out.push([from, to]);
      continue;
    }
    // Folding can change the length of these only in rare cases; then the whole part is marked.
    const steady = word.length === to - from;
    for (const term of terms) {
      const at = term.run ? word.indexOf(term.word) : -1;
      if (at >= 0) out.push(steady ? [from + at, from + at + term.word.length] : [from, to]);
    }
  }
  return out
    .sort((a, b) => a[0] - b[0])
    .filter((one, i, list) => i === 0 || one[0] >= list[i - 1][1]);
}
