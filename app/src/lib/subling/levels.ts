import { findSubtitles, readSubtitle } from "@/lib/download/keep-subtitles";
import type { Meta } from "@/lib/cinemeta";
import type { Settings } from "@/lib/settings/types";
import { isAdultPlayback } from "@/lib/streams/for-adults";
import { languageName } from "@/lib/subtitles/language";
import { parseSubtitle } from "@/lib/subtitles/parser";
import { rankSubtitleCandidates } from "@/lib/subtitles/search";
import type { PlayerSrc } from "@/lib/view";
import { askSubling, sublingSettings, sublingWords } from "./host";
import { sublingLanguages, isLearning } from "./languages";
import { countsOf, keepCount, type VideoPlace } from "./met";
import { owner, placeOf } from "./met-now";
import { askWords } from "./words-worker";

type Title = VideoPlace["title"];
/** How much of a title's subtitles somebody can follow. `known` and `learning` are parts of 1. */
export type TitleLevel = {
  title: Title;
  known: number;
  learning: number;
  /** Films count as one. */
  episodes: number;
  /** When it was last read. */
  last: number;
};
export type LevelMap = {
  levels: TitleLevel[];
  /** So many words Pier takes for known. With few, every number is too low. */
  marked: number;
};

/** Fewer words than this is a trailer, a song or a subtitle with only the signs. */
const ENOUGH_WORDS = 200;
/** Below this many known words the answer says more about the list than about the person. */
export const FEW_MARKED = 300;
const TRIES = 3;
/** SL.WORD_LEVELS (public/subling/shared/settings.js). */
const WORD_LEVELS = [0, 250, 1000, 2500, 5000, 10000];

const watchers = new Set<() => void>();
export function onLevels(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

async function countText(
  whose: string,
  lang: string,
  place: VideoPlace,
  texts: string[],
): Promise<boolean> {
  const { total, words } = await askWords<{ total: number; words: [string, number][] }>({
    op: "count",
    lang,
    texts,
  });
  if (total < ENOUGH_WORDS) return false;
  await keepCount(whose, lang, place, { last: Date.now(), total, words });
  for (const watcher of watchers) watcher();
  return true;
}

/** What plays brought its subtitles along: they are counted without asking anybody for more. */
export async function readInVideo(src: PlayerSrc, lang: string, srt: string): Promise<void> {
  const learning = sublingLanguages()?.learning;
  const place = placeOf(src);
  if (!learning || !place || !isLearning(lang, learning)) return;
  await countText(
    owner(),
    learning,
    place,
    parseSubtitle(srt, "srt").map((cue) => cue.text),
  ).catch((error) => console.warn("[subling] these subtitles could not be counted", error));
}

export type Checked = "done" | "none" | "failed";

/** Looks at one film, or the first episode of a show, through Pier's normal subtitle search. */
export async function checkTitle(
  meta: Pick<Meta, "id" | "type" | "name" | "poster" | "background" | "addonOrigin">,
  lang: string,
  settings: Settings,
  authKey: string | null,
  { find, read } = { find: findSubtitles, read: readSubtitle },
): Promise<Checked> {
  if (isAdultPlayback({ meta })) return "none";
  const { id, type, name, poster, background } = meta;
  // Somebody else may open Pier before it is counted.
  const whose = owner();
  const episode = type === "movie" ? undefined : { season: 1, episode: 1 };
  const item = {
    metaId: id,
    title: name,
    season: episode?.season ?? null,
    episode: episode?.episode ?? null,
  };
  const wanted = [languageName(lang)];
  let failed = false;
  try {
    const { usable, hints } = await find(item, wanted, settings, authKey);
    const fits = usable.filter(
      (one) =>
        isLearning(one.lang, lang) && !one.forced && !one.foreignOnly && !one.machineTranslated,
    );
    const place: VideoPlace = {
      kind: "video",
      title: { id, type, name, poster, background },
      ...(episode && { episode }),
    };
    for (const one of rankSubtitleCandidates(fits, wanted, hints).slice(0, TRIES)) {
      try {
        const { format, text } = await read(one, item);
        const texts = parseSubtitle(text, format).map((cue) => cue.text);
        if (await countText(whose, lang, place, texts)) return "done";
      } catch (error) {
        failed = true;
        console.warn("[subling] a subtitle could not be read", error);
      }
    }
  } catch (error) {
    failed = true;
    console.warn("[subling] no subtitles to count", error);
  }
  return failed || globalThis.navigator?.onLine === false ? "failed" : "none";
}

const lists = new Map<string, Promise<unknown>>();
/** Subling's own lists for a language don't change while Pier is open. */
function once<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const held = lists.get(key) as Promise<T> | undefined;
  if (held) return held;
  const got = ask();
  lists.set(key, got);
  got.catch(() => lists.delete(key));
  return got;
}

/** Every title that was counted, by what this person knows now. */
export async function levelMap(
  lang: string,
  only?: readonly string[],
  subling = { words: sublingWords, settings: sublingSettings, ask: askSubling },
): Promise<LevelMap> {
  const rows = await countsOf(owner(), lang, only);
  if (!rows.length) return { levels: [], marked: 0 };
  const [{ statuses, times }, settings] = await Promise.all([
    subling.words(lang),
    subling.settings(),
  ]);
  const level = Number((settings.knownLevel as Record<string, unknown> | undefined)?.[lang]) || 0;
  const common = WORD_LEVELS[Math.min(WORD_LEVELS.length - 1, Math.max(0, Math.round(level)))];
  const [families, top] = await Promise.all([
    settings.wordFamilies === false
      ? ""
      : once(`families:${lang}`, () =>
          subling.ask<{ pairs?: string }>({ type: "words.families", lang }),
        ).then(
          ({ pairs }) => pairs ?? "",
          () => "",
        ),
    common
      ? once(`top:${lang}:${common}`, () =>
          subling.ask<{ words?: string[] }>({ type: "words.top", lang, n: common }),
        ).then(({ words }) => words ?? [])
      : [],
  ]);
  const shares = await askWords<{ known: number; learning: number }[]>({
    op: "share",
    lang,
    statuses,
    times,
    families,
    common: top,
    titles: rows.map((row) => row.words),
  });
  const titles = new Map<string, TitleLevel & { total: number }>();
  rows.forEach(({ place, total, last }, i) => {
    const held = titles.get(place.title.id);
    const { known, learning } = shares[i];
    titles.set(place.title.id, {
      title: !held || last > held.last ? place.title : held.title,
      known: (held?.known ?? 0) + known,
      learning: (held?.learning ?? 0) + learning,
      total: (held?.total ?? 0) + total,
      episodes: (held?.episodes ?? 0) + 1,
      last: Math.max(held?.last ?? 0, last),
    });
  });
  return {
    levels: [...titles.values()].map(({ total, ...one }) => ({
      ...one,
      known: total ? one.known / total : 0,
      learning: total ? one.learning / total : 0,
    })),
    marked:
      Object.values(statuses).filter((status) => status === 2 || status === 3).length + top.length,
  };
}

/** The steps of SL.levelOf (public/subling/shared/settings.js), going by the number that is shown. */
export function levelWord(known: number): string {
  const pct = aboutPercent(known);
  return pct >= 95
    ? "Easy to follow"
    : pct >= 85
      ? "Comfortable"
      : pct >= 70
        ? "Challenging"
        : "Hard to follow";
}

/** "About 80 %": in steps of five, and exact only near the top, where one more matters. */
export function aboutPercent(known: number): number {
  const pct = known * 100;
  return pct >= 90 ? Math.floor(pct) : Math.round(pct / 5) * 5;
}
