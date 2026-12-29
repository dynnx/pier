import { t } from "@/lib/i18n";
import { isWindowsDesktop } from "@/lib/platform";
import { askInPlayer } from "@/lib/player/player-question";
import type { EarsCheck, MadeTexts } from "./made";

function languageName(language: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(language) ?? language;
  } catch {
    return language;
  }
}

/** Shown over the video when subtitles can't be made from its sound. */
export const madeTexts: MadeTexts = {
  unable: () =>
    isWindowsDesktop()
      ? t("This PC can't make subtitles from the sound.")
      : t("Making subtitles from the sound needs macOS 26 or later."),
  language: (language) =>
    isWindowsDesktop()
      ? t("This PC can't turn {language} speech into text.", { language: languageName(language) })
      : t("This Mac can't turn {language} speech into text.", { language: languageName(language) }),
  otherSound: (language) =>
    t("This sound isn't in {language}. Pick a {language} audio track first.", {
      language: languageName(language),
    }),
  oneConnection: () =>
    t(
      "Subling stopped listening. This channel allows one connection at a time, and the picture needs it.",
    ),
  slow: () => t("Subling stopped listening, because the video kept waiting for data."),
  noSound: () => t("Subling couldn't read the sound of this video."),
  stopped: () => t("The listening stopped."),
};

/** Asked once, before the first subtitles that begin by themselves on live TV (live-subs.ts). */
export async function askLiveSubtitles(
  { installed, megabytes }: EarsCheck,
  language: string,
): Promise<boolean | null> {
  const text = installed
    ? t(
        "Make subtitles from the sound on live TV, always? This uses the processor, and the picture plays a few seconds behind so the lines are in time. You can turn it off per channel or in Settings.",
      )
    : megabytes
      ? t(
          "Make subtitles from the sound on live TV, always? This needs one download of speech files, about {size} MB, and uses the processor. The picture plays a few seconds behind so the lines are in time. You can turn it off per channel or in Settings.",
          { size: megabytes },
        )
      : t(
          "Make subtitles from the sound on live TV, always? This needs one download of speech files, up to a few hundred MB, and uses the processor. The picture plays a few seconds behind so the lines are in time. You can turn it off per channel or in Settings.",
        );
  const yes = await askInPlayer({ text, yes: t("Turn on"), no: t("No") });
  if (yes) agreed.add(speechFiles(language));
  return yes;
}

/** On Windows one set of files serves every language. */
const speechFiles = (language: string) => (isWindowsDesktop() ? "all" : language);

/** The download was part of a question that got a yes. */
const agreed = new Set<string>();

/** Languages refused since Harbor was opened: not asked again by itself for every video. */
const refused = new Set<string>();

export async function mayDownloadSpeech(
  wanted: string,
  asked: boolean,
  megabytes = 200,
): Promise<boolean> {
  const language = speechFiles(wanted);
  if (agreed.has(language)) return true;
  if (!asked && refused.has(language)) return false;
  const yes = !!(await askInPlayer({ text: question(language, megabytes), yes: t("Download") }));
  if (yes) refused.delete(language);
  else refused.add(language);
  return yes;
}

function question(language: string, megabytes: number): string {
  if (isWindowsDesktop())
    return t(
      "To write subtitles from the sound, Pier needs the Whisper speech files. That is one download of about {size} MB, for all languages. The sound is turned into text on this PC and goes nowhere else. Download them now?",
      { size: megabytes },
    );
  return t(
    "To write {language} subtitles, your Mac needs Apple's speech files for {language}. They come from Apple, a few hundred MB, only this once. The sound is turned into text on this Mac and goes nowhere else. Download them now?",
    { language: languageName(language) },
  );
}
