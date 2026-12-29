/** Pictures and flags in a name say nothing when they are read out. */
const PICTURES =
  /(?:\p{RI}\p{RI}|[\p{Extended_Pictographic}\p{Emoji_Presentation}][\p{Emoji_Modifier}\uFE0E\uFE0F\u20E3]*(?:\u200D[\p{Extended_Pictographic}][\p{Emoji_Modifier}\uFE0E\uFE0F]*)*|[\uFE0E\uFE0F\u200B-\u200D\u2060\uFEFF])/gu;
const EDGES = /^[\s|·•:,;/_–—-]+|[\s|·•:,;/_–—-]+$/gu;

/** A name in words: pictures dropped, nothing left hanging. Empty when there were only pictures. */
export function wordsOf(name: string | null | undefined): string {
  const left = (name ?? "")
    .replace(PICTURES, " ")
    .replace(/\(\s*\)|\[\s*\]/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(EDGES, "");
  return /[\p{L}\p{N}]/u.test(left) ? left : "";
}
