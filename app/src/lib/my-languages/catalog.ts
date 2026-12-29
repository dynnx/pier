import {
  ALL_LANGUAGE_NAMES,
  isKnownLanguage,
  languageName,
  normalizeLang,
} from "@/lib/subtitles/language";

export type Language = {
  /** The English name, which is what settings keep. */
  name: string;
  code: string;
  /** What its speakers call it. */
  own: string;
  /** What it is called in Pier's language. */
  local: string;
  keys: string[];
};

/** Written the way people type them, where that is another script than the name's own. */
const ALSO: Record<string, string[]> = {
  ja: ["nihongo", "にほんご", "ニホンゴ"],
  zh: ["zhongwen", "putonghua", "mandarin", "cantonese", "汉语", "漢語", "普通话", "國語"],
  ko: ["hangugeo", "hanguk", "한국말", "조선말"],
  ru: ["russkiy", "russkij"],
  hi: ["hindee"],
  ar: ["arabi", "alarabiya", "عربي"],
  el: ["ellinika"],
  he: ["ivrit"],
  fa: ["farsi"],
  th: ["phasa thai"],
  uk: ["ukrainska"],
  es: ["castellano", "castilian"],
  "es-419": ["latino", "latam", "mexico", "méxico", "argentina", "español latino"],
  "pt-br": ["brasil", "brazilian", "brasileiro", "dublado"],
  tl: ["filipino", "pilipino"],
};

/** Lower case, without accents, so that "turkce" finds Türkçe and "espanol" finds español. */
export function plain(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .replace(/ł/g, "l")
    .replace(/ø/g, "o")
    .replace(/ß/g, "ss")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

function called(code: string, locale: string): string {
  try {
    const said = new Intl.DisplayNames([locale], { type: "language", fallback: "none" }).of(code);
    if (said) return said.charAt(0).toLocaleUpperCase(locale) + said.slice(1);
  } catch {
    /* This computer does not know it. */
  }
  return "";
}

const made = new Map<string, Language[]>();
/** Every language Pier knows, named in the language Pier is in. */
export function allLanguages(ui: string): Language[] {
  const kept = made.get(ui);
  if (kept) return kept;
  const list = ALL_LANGUAGE_NAMES.map((name) => describe(name, ui));
  made.set(ui, list);
  return list;
}

export function describe(name: string, ui: string): Language {
  const code = normalizeLang(name);
  const own = called(code, code) || name;
  // Names in English stay the ones Pier always used.
  const local = (ui !== "en" && called(code, ui)) || name;
  const base = code.split("-")[0];
  const keys = [
    local,
    own,
    name,
    called(code, "en"),
    code,
    ...(ALSO[code] ?? []),
    ...(base === code ? [] : [base]),
  ];
  return { name, code, own, local, keys: [...new Set(keys.map(plain).filter(Boolean))] };
}

/** How well a language answers to what was typed; lower is better, null not at all. */
function fits(language: Language, typed: string, code: string): number | null {
  const [local, own, name] = [language.local, language.own, language.name].map(plain);
  if ([local, own, name].includes(typed)) return 0;
  if (code && language.code === code) return 1;
  if ([local, own, name].some((k) => k.startsWith(typed))) return 2;
  if (language.keys.some((k) => k.length > 2 && k.startsWith(typed))) return 3;
  if (
    language.keys.some((k) =>
      k.split(/[\s()/,-]+/).some((w) => w.length > 2 && w.startsWith(typed)),
    )
  )
    return 4;
  return typed.length > 2 && language.keys.some((k) => k.includes(typed)) ? 5 : null;
}

/** The languages that answer to what was typed, best first; otherwise the order they came in. */
export function findLanguages(list: Language[], text: string): Language[] {
  const typed = plain(text);
  if (!typed) return list;
  const known = isKnownLanguage(typed) ? normalizeLang(typed) : "";
  const all = list.map((language, at) => ({ language, at, fit: fits(language, typed, known) }));
  // "hin" stands inside "Chinese" too; that only counts when no name begins with it.
  const begins = all.some((x) => x.fit !== null && x.fit < 5);
  return all
    .filter((x) => x.fit !== null && (!begins || x.fit < 5))
    .sort((a, b) => a.fit! - b.fit! || a.at - b.at)
    .map((x) => x.language);
}

export const sameLanguage = (a: string, b: string) => normalizeLang(a) === normalizeLang(b);
export const canonical = (l: string) => (isKnownLanguage(l) ? languageName(l) : l);
