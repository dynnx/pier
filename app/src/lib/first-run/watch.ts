import type { SublingTv } from "@/lib/subling/tv/config";
import { FILM_ORDER, filmLanguageOf, type FilmLanguage } from "./films";

/*
 * "How do you want to watch?", without its looks: the languages to learn.
 */

/** Every language in the row, except the one Pier is in. */
export const languagesToLearn = (ui: string): FilmLanguage[] =>
  FILM_ORDER.filter((code) => code !== ui);

/** The language learned until now, else Japanese, and English for somebody who reads Japanese. */
export function guessLearning(ui: string, was: Pick<SublingTv, "on" | "learning">): FilmLanguage {
  const before = was.on ? filmLanguageOf(was.learning) : null;
  if (before && before !== ui) return before;
  return ui === "ja" ? "en" : "ja";
}

/**
 * The language someone already learns with Subling when it is not one of those. It stands in the
 * row too, so going on keeps it.
 */
export function learnedElsewhere(
  ui: string,
  was: Pick<SublingTv, "on" | "learning">,
): string | null {
  const own = was.learning.toLowerCase().split("-")[0] === ui;
  return was.on && !own && !filmLanguageOf(was.learning) ? was.learning : null;
}
