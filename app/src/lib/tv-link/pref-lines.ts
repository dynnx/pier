import { DEFAULT } from "@/lib/settings/defaults";
import type { Settings } from "@/lib/settings/types";
import { one, type Json, type SyncLine } from "./sync";

// Settings that mean the same in every app, under names they all know. This app also keeps them
// in its own `set|web|` line, which its older versions listen to. The two are one setting
// (`twin` in sync.ts): the newer time counts, and both get the same value with that same time.

type Stores = {
  settings: () => Settings;
  update: (patch: Partial<Settings>) => void;
};

/** Languages are kept by name here and travel as a code. */
type Languages = {
  codeOf: (name: string) => string | null;
  nameOf: (code: string) => string | null;
};

const own = (name: keyof Settings): string => `set|web|${name}`;

export function prefLines(stores: Stores, { codeOf, nameOf }: Languages): SyncLine[] {
  const s = stores.settings;

  /** `write` gives what to change, or nothing when the store already says the same. */
  const pref = (
    key: string,
    name: keyof Settings,
    start: Json,
    read: () => Json | undefined,
    write: (value: Json) => Partial<Settings> | null,
  ): SyncLine => ({
    ...one(key, start, read, (given) => {
      const value = given ?? start;
      if (typeof value !== typeof start || value === read()) return;
      const patch = write(value);
      if (patch) stores.update(patch);
    }),
    twin: own(name),
  });

  type Switch = {
    [K in keyof Settings]-?: Settings[K] extends boolean ? K : never;
  }[keyof Settings];
  const onOff = (key: string, name: Switch): SyncLine =>
    pref(
      key,
      name,
      DEFAULT[name],
      () => s()[name],
      (value) => ({ [name]: value }) as Partial<Settings>,
    );

  const seconds = (key: string, name: "seekForwardStepSec" | "seekBackStepSec"): SyncLine =>
    pref(
      key,
      name,
      10,
      () => s()[name],
      (value) => {
        const length = Math.round(value as number);
        return length >= 1 && length <= 600 ? { [name]: length } : null;
      },
    );

  return [
    pref(
      "pref|resume",
      "resumePlayback",
      true,
      // Asking first is going on too.
      () => s().resumePlayback || s().resumePrompt,
      (value) =>
        value ? { resumePlayback: true } : { resumePlayback: false, resumePrompt: false },
    ),
    seconds("pref|seekForward", "seekForwardStepSec"),
    seconds("pref|seekBack", "seekBackStepSec"),
    pref(
      "pref|secondSubtitles",
      "secondarySubLang",
      "",
      () => {
        const name = s().secondarySubLang.trim();
        // One without a code can't be told to anyone, and is not "none" either.
        return name ? (codeOf(name) ?? undefined) : "";
      },
      (value) => {
        const name = value === "" ? "" : nameOf(value as string);
        return name === null ? null : { secondarySubLang: name };
      },
    ),
    onOff("pref|hideSoundDescriptions", "subHideSdh"),
    onOff("pref|showSkipButton", "showSkipButton"),
    pref(
      "pref|seasonPacks",
      "streamSeasonPacks",
      true,
      // "Single episodes first" still uses them.
      () => s().streamSeasonPacks !== "hide",
      (value) => ({ streamSeasonPacks: value ? "auto" : "hide" }),
    ),
    pref(
      "pref|maxSizeGB",
      "streamMaxSizeGb",
      0,
      () => s().streamMaxSizeGb,
      (value) => {
        const size = value as number;
        return size >= 0 && size <= 1000 ? { streamMaxSizeGb: size } : null;
      },
    ),
    onOff("pref|preferHDR", "streamPreferHdr"),
    // On at the start here and off on the Apple apps, so nothing is sent before somebody chose.
    onOff("pref|hideSpoilerNames", "spoilerHideTitles"),
    onOff("pref|hideSpoilerStories", "spoilerHideDescriptions"),
  ];
}

/** Lines that were shared before, with the setting each one has in `set|web|` too. */
const EARLIER: Record<string, keyof Settings> = {
  "pref|keepSameSource": "seasonSourceLock",
  "pref|hideCinema": "streamHideCinema",
  "pref|maxQuality": "streamMaxQuality",
  "pref|minQuality": "streamMinQuality",
  "pref|sublingSoundMatch": "sublingSoundMatch",
  "sports.hideScores": "sportsHideScores",
};

export const withTwin = (line: SyncLine): SyncLine =>
  EARLIER[line.key] ? { ...line, twin: own(EARLIER[line.key]) } : line;
