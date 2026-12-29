import { useState } from "react";
import type { FilmLanguage } from "@/lib/first-run/films";
import { savedLearning, skippedLanguages } from "@/lib/first-run/learning";
import { guessLearning, languagesToLearn, learnedElsewhere } from "@/lib/first-run/watch";
import { useUiLanguage, type UiLanguage } from "@/lib/i18n";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { pierWithoutSubling } from "@/lib/settings/subling-wait";
import { chooseSublingLanguages } from "@/lib/subling/host";

/**
 * The answer to "How do you want to watch?", kept above the pages of setup so coming back from a
 * later one finds it again. Same rules as the computer app's first run.
 */
export function useBpWatchChoice() {
  const { settings, update } = useSettings();
  const ui = useUiLanguage();
  const kid = useActiveKid() !== null;
  /** What was learned before setup, whatever a first try here saved. */
  const [before] = useState(settings.sublingTv);
  /** On a new Pier Subling is off until it is chosen, also after a yes here was taken back. */
  const [startedWithout] = useState(() => pierWithoutSubling(settings));
  const [film, setFilm] = useState<FilmLanguage>(() => guessLearning(ui, before));
  const [picked, setPicked] = useState(false);
  const [learning, setLearning] = useState(() => !kid && settings.sublingTv.on);

  const elsewhere = learnedElsewhere(ui, before);
  const codes: string[] = languagesToLearn(ui);
  if (elsewhere) codes.unshift(elsewhere);

  return {
    learning,
    setLearning,
    /** The languages in the row, and the one that is lit. */
    codes,
    elsewhere,
    code: (elsewhere && !picked ? elsewhere : film) as string,
    pick(code: string) {
      // Back to the language they came with: nothing about it changes.
      if (code === elsewhere) return setPicked(false);
      setFilm(code as FilmLanguage);
      setPicked(true);
    },
    /** Pier's own language can't be the one to learn. */
    speak(code: UiLanguage) {
      if (!picked || film === code) setFilm(guessLearning(code, before));
    },
    save(learns: boolean) {
      const learning = learns && !kid;
      setLearning(learning);
      const choice = { native: ui, film, learning, picked };
      const { patch, pair } = savedLearning(settings, before, choice, startedWithout);
      update(patch);
      if (pair) void chooseSublingLanguages(pair);
    },
    /** Setup is put away for good before the question was answered. */
    skip() {
      const patch = skippedLanguages(settings, ui);
      if (patch) update(patch);
    },
  };
}

export type BpWatchChoice = ReturnType<typeof useBpWatchChoice>;
