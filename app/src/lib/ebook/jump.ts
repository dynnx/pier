import { ebookParagraphs } from "./chapter-locations";

/** The chapter where this part of the whole book is, and how far into it. The reader counts a place the same way. */
export function chapterAt(
  part: number,
  chapters: number,
): { index: number; within: number } | null {
  if (!(chapters > 0) || !(part >= 0)) return null;
  // Places are kept in whole percents: a hair over the edge still belongs to the next chapter.
  const at = Math.min(part, 1) * chapters + 1e-6;
  const index = Math.min(chapters - 1, Math.floor(at));
  return { index, within: Math.max(0, Math.min(1, at - index)) };
}

/** The paragraph that far into a chapter. */
export function lineAt(text: string, within: number): number {
  return Math.round(
    Math.max(0, Math.min(1, within)) * Math.max(0, ebookParagraphs(text).length - 1),
  );
}

/** A chapter that is a page in a PDF. */
export const isPdfChapter = (id: string): boolean => /"pdf:\d+"\]$/.test(id);
