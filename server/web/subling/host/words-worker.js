/* Splits text into words as Subling does, away from the page (src/lib/subling/words-worker.ts).
 * Uses Subling's own files, so a word here is the same word there. */
"use strict";
// Its settings file expects an extension around it; nothing in here asks it for anything.
self.chrome = self.chrome || { storage: { onChanged: { addListener() {} } }, runtime: {} };
importScripts(
  "../shared/langs.js",
  "../shared/settings.js",
  "../content/tokenize.js",
  "../content/parse.js",
);
const SL = self.SL;

/** The words of one text, without "[music]" and "(laughs)", as Player.tokens leaves them out. */
function wordsOf(text, lang) {
  const spans = SL.parse && SL.parse.soundSpans ? SL.parse.soundSpans(text) : [];
  const words = [];
  let at = 0;
  for (const token of SL.tokenize(text, lang)) {
    const i = text.indexOf(token.t, at);
    if (i >= 0) at = i + token.t.length;
    if (!token.w || !token.k || token.k.length > 60) continue;
    if (i >= 0 && spans.some(([from, to]) => i >= from && i < to)) continue;
    words.push([token.k, token.t]);
  }
  return words;
}

/** In these every noun is written large, or no letter is: a name can't be told from a word. */
const NO_NAMES = new Set(["de", "ja", "zh-CN", "zh-TW", "yue", "th", "lo", "km", "my", "ko", "ar", "he", "hi", "fa", "ur"]);
const SENTENCE_END = /[.!?…:。！？]["'”’»)\]]*\s*$/u;

/**
 * How often each word is in a subtitle. A word that is only ever written large, also within a
 * sentence, is a name: nobody has to learn those, so they count neither way.
 */
function count(texts, lang) {
  const seen = new Map(); // key -> [times, small somewhere, large within a sentence]
  const shouted = !texts.some((text) => /\p{Ll}/u.test(text));
  for (const text of texts) {
    let at = 0;
    for (const [key, spelling] of wordsOf(text, lang)) {
      const i = Math.max(at, text.indexOf(spelling, at));
      const before = text.slice(0, i);
      at = i + spelling.length;
      const one = seen.get(key) || [0, false, false];
      one[0]++;
      const large = /^\p{Lu}/u.test(spelling);
      const within = /[\p{L}\p{N}]/u.test(before) && !SENTENCE_END.test(before) && !/\n\s*[-–—]\s*$/.test(before);
      if (!large) one[1] = true;
      // "NO WAY" is loud, not a name; "I" is always large.
      else if (within && /\p{Ll}/u.test(spelling) && !(lang === "en" && /^i(['’]|$)/.test(key))) one[2] = true;
      seen.set(key, one);
    }
  }
  const words = [];
  let total = 0;
  let names = 0;
  for (const [key, [times, small, large]] of seen) {
    if (large && !small && !shouted && !NO_NAMES.has(lang)) names += times;
    else {
      words.push([key, times]);
      total += times;
    }
  }
  return { total, names, words };
}

/** Of each title's words, how many are known and being learned, by Subling's own rule (content/core.js). */
function share({ statuses, times, families, common, titles }) {
  const map = SL.wordMap ? SL.wordMap(statuses) : statuses;
  const fam = new Map();
  for (const line of families.split("\n")) {
    const i = line.indexOf("\t");
    if (i > 0) fam.set(line.slice(0, i), line.slice(i + 1));
  }
  const inherited = fam.size ? SL.familyResolver(map, fam, times) : () => null;
  const level = new Set(common);
  const statusOf = (word) => {
    const own = SL.own(map, word);
    if (own) return own;
    const from = inherited(word);
    if (from) return from.status;
    return level.has(word) && !SL.hasOwn(map, word) && !SL.hasOwn(times, word) ? 2 : 0;
  };
  return titles.map((words) => {
    let known = 0;
    let learning = 0;
    for (const [word, n] of words) {
      const status = statusOf(word);
      if (status === 2 || status === 3) known += n;
      else if (status === 1) learning += n;
    }
    return { known, learning };
  });
}

self.onmessage = ({ data }) => {
  const { id, op, lang, texts } = data;
  try {
    const known = SL.normLang(lang);
    if (op === "words") self.postMessage({ id, result: texts.map((text) => wordsOf(String(text), known)) });
    else if (op === "count") self.postMessage({ id, result: count(texts.map(String), known) });
    else if (op === "share") self.postMessage({ id, result: share(data) });
    else throw new Error("Unknown question: " + op);
  } catch (error) {
    self.postMessage({ id, error: String((error && error.message) || error) });
  }
};
