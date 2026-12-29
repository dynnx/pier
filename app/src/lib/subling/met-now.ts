import { t } from "@/lib/i18n";
import { installedEBookPlugins } from "@/lib/ebook/extensions";
import { leavesNoTrace } from "@/lib/own-channels/tune";
import { isLivePlaybackSrc } from "@/lib/player/live-src";
import { isAdultPlayback } from "@/lib/streams/for-adults";
import type { PlayerSrc } from "@/lib/view";
import { askSubling, sublingSettings, type ShownLine } from "./host";
import { journeyOf, metCounts, noteMet, type Meeting, type MetPlace, type VideoPlace } from "./met";
import { ofNuvio } from "./nuvio-words";
import { wordsProfileId } from "./owner";

/** Whose words: the open profile, and on a Nuvio account that account's. */
export function owner(): string {
  const id = wordsProfileId();
  return id.startsWith("nuvio-") ? ofNuvio(id) : id;
}

/** A book from an 18+ extension. */
const isAdultBook = (id: string): boolean => {
  const from = /^source:([^:]+):/.exec(id)?.[1];
  return (
    !!from &&
    installedEBookPlugins().some(({ id, nsfw }) => nsfw && encodeURIComponent(id) === from)
  );
};

/** The film or episode, as it is kept. Null for live TV, which has no moment to go back to, 18+, and a channel that keeps nothing. */
export function placeOf(src: PlayerSrc): VideoPlace | null {
  if (isLivePlaybackSrc(src) || src.isReplay || isAdultPlayback(src) || leavesNoTrace(src))
    return null;
  const { id, type, name, poster, background } = src.meta;
  if (!id) return null;
  const { overview: _long, rating: _rating, ...episode } = src.episode ?? {};
  return {
    kind: "video",
    title: { id, type, name: name || src.title || "", poster, background },
    ...(src.episode && { episode: episode as PlayerSrc["episode"] }),
  };
}

/** A line of a film or episode was shown. */
export function metInVideo(src: PlayerSrc, { lang, ...line }: ShownLine): void {
  const place = placeOf(src);
  if (place) noteMet(owner(), lang, place, { ...line, at: Date.now() });
}

export function metInBook(
  place: Extract<MetPlace, { kind: "book" }>,
  { lang, ...line }: ShownLine,
): void {
  if (isAdultBook(place.book.id)) return;
  noteMet(owner(), lang, place, { ...line, at: Date.now() });
}

type Families = { baseOf: Map<string, string>; forms: Map<string, string[]> };
const WAIT_MS = 3000;
const families = new Map<string, Promise<Families | null>>();

/** Subling's word families: "vais" and "allons" are forms of "aller". Null without a list. */
async function familiesOf(lang: string): Promise<Families | null> {
  if ((await sublingSettings().catch(() => ({}) as Record<string, unknown>)).wordFamilies === false)
    return null;
  let held = families.get(lang);
  if (!held) {
    held = askSubling<{ pairs?: string }>({ type: "words.families", lang }).then((got) => {
      const baseOf = new Map<string, string>();
      const forms = new Map<string, string[]>();
      for (const line of String(got?.pairs ?? "").split("\n")) {
        const [form, base] = line.split("\t");
        if (!form || !base) continue;
        baseOf.set(form, base);
        forms.set(base, [...(forms.get(base) ?? []), form]);
      }
      return { baseOf, forms };
    });
    families.set(lang, held);
    held.catch(() => families.delete(lang));
  }
  // Subling may still be starting; the word itself is looked up in any case.
  return Promise.race([
    held.catch(() => null),
    new Promise<null>((done) => setTimeout(done, WAIT_MS, null)),
  ]);
}

const formsIn =
  (known: Families | null) =>
  (word: string): string[] => {
    const base = known?.baseOf.get(word) ?? word;
    return [...new Set([word, base, ...(known?.forms.get(base) ?? [])])];
  };

/** What the Words page says under each word that was met somewhere. */
export async function metLabels(lang: string, words: string[]): Promise<Record<string, string>> {
  const counts = await metCounts(owner(), lang, words, formsIn(await familiesOf(lang)));
  return Object.fromEntries(
    Object.entries(counts).map(([word, count]) => [
      word,
      count === 1 ? t("Met in one place") : t("Met in {count} places", { count }),
    ]),
  );
}

export async function journeyOfWord(lang: string, word: string): Promise<Meeting[]> {
  return journeyOf(owner(), lang, formsIn(await familiesOf(lang))(word));
}

export type AskedWord = { lang: string; word: string };
const watchers = new Set<(asked: AskedWord) => void>();
export function askJourney(asked: AskedWord): void {
  for (const watcher of watchers) watcher(asked);
}
export function onJourneyAsked(watcher: (asked: AskedWord) => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

type BookPlace = { book: string; chapter: string; within: number; at: number };
let bookPlace: BookPlace | null = null;
const BOOK_PLACE_MS = 60_000;

/** The book is opened next, and its page goes on to this chapter once it has them. */
export function askBookPlace(book: string, chapter: string, within: number): void {
  bookPlace = { book, chapter, within, at: Date.now() };
}
/** Taken once, by the page that has the chapter. */
export function takeBookPlace(book: string, chapters: { id: string }[]): BookPlace | null {
  const asked = bookPlace;
  if (!asked || asked.book !== book || Date.now() - asked.at > BOOK_PLACE_MS) return null;
  if (!chapters.some((one) => one.id === asked.chapter)) return null;
  bookPlace = null;
  return asked;
}
