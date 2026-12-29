import { useEffect, useRef } from "react";
import { writtenIn } from "@/lib/ebook/device-voice";
import { useSettings } from "@/lib/settings";
import { isLearning, learningLanguage, useSublingLanguages } from "./languages";
import type { MetPlace } from "./met";
import { metInBook } from "./met-now";
import { wordsOfTexts } from "./words-worker";

/** A paragraph counts as read after this long, so paging through a chapter is not. */
const READ_MS = 2500;
/** Further than this from the last one is a jump: what lies between was not read. */
const STEP = 8;

/** Its sentences, each with how far into the chapter its paragraph is. */
export function sentencesOf(paragraphs: string[], from: number, to: number, lang: string) {
  const cut = new Intl.Segmenter(lang, { granularity: "sentence" });
  const end = Math.max(1, paragraphs.length - 1);
  return paragraphs
    .slice(from, to + 1)
    .flatMap((paragraph, i) =>
      [...cut.segment(paragraph)]
        .map(({ segment }) => ({ text: segment.trim(), pos: (from + i) / end }))
        .filter(({ text }) => text),
    );
}

type Reading = {
  book: Extract<MetPlace, { kind: "book" }>["book"];
  chapter: Extract<MetPlace, { kind: "book" }>["chapter"];
  paragraphs: string[];
  /** The paragraph being read. */
  line: number;
};

/** The paragraphs that are read now, after the one read last. */
export function paragraphsRead(last: number | null, line: number): [from: number, to: number] {
  return last !== null && line > last && line - last <= STEP ? [last + 1, line] : [line, line];
}

/** Keeps where the words of a book in the language being learned were met. */
export function useMetInBook({ book, chapter, paragraphs, line }: Reading): void {
  const { settings } = useSettings();
  useSublingLanguages();
  const learning = learningLanguage(settings);
  const last = useRef<{ paragraphs: string[]; line: number } | null>(null);
  const place = useRef({ book, chapter });
  place.current = { book, chapter };
  useEffect(() => {
    if (!learning || !paragraphs.length) return;
    const timer = setTimeout(() => {
      const before = last.current?.paragraphs === paragraphs ? last.current.line : null;
      last.current = { paragraphs, line };
      if (!isLearning(writtenIn(paragraphs), learning)) return;
      const [from, to] = paragraphsRead(before, line);
      const lines = sentencesOf(paragraphs, from, to, learning);
      const here = place.current;
      wordsOfTexts(
        lines.map(({ text }) => text),
        learning,
      )
        .then((words) =>
          lines.forEach((one, i) =>
            metInBook({ kind: "book", ...here }, { ...one, lang: learning, words: words[i] }),
          ),
        )
        .catch((error) => console.warn("[subling] a page's words could not be read", error));
    }, READ_MS);
    return () => clearTimeout(timer);
  }, [learning, paragraphs, line]);
}
