import type { Settings } from "@/lib/settings/types";
import type { Json, SyncLine } from "@/lib/tv-link/sync";
import { heardList, isWorkedOut, LANGUAGE_LISTS, type Which } from "./setting";

/**
 * One list of languages between devices, in the format of every Pier (tools/parity/KEYS.md). Only a
 * list somebody set is told, also when it is as it started, such as only English. That nobody chose
 * here, or no more, is no news for the others.
 */
export function languagesLine(
  key: string,
  which: Which,
  settings: () => Settings,
  update: (patch: Partial<Settings>) => void,
  tell: (names: string[]) => Json,
  hear: (value: Json) => string[] | null,
): SyncLine {
  const { name, start } = LANGUAGE_LISTS[which];
  return {
    key,
    // From before this was kept, and as it started: nobody can tell whether that was a choice.
    get start() {
      const said = settings().languagesSaid;
      return !said || said[which] === false ? tell([...start]) : null;
    },
    read: () => (isWorkedOut(settings(), which) ? {} : { [key]: tell(settings()[name]) }),
    away: () => isWorkedOut(settings(), which),
    write: ({ [key]: value }) => {
      const now = settings();
      if (value === null) return update(heardList(now, which, null));
      const next = hear(value);
      // What it has already, only with its region: that stays.
      const same = next && JSON.stringify(tell(next)) === JSON.stringify(tell(now[name]));
      if (next && !(same && !isWorkedOut(now, which))) update(heardList(now, which, next));
    },
  };
}

/** "Languages I understand": English names, best first. */
export const myLanguagesLine = (
  settings: () => Settings,
  update: (patch: Partial<Settings>) => void,
): SyncLine =>
  languagesLine(
    "set|web|preferredLanguages",
    "mine",
    settings,
    update,
    (names) => names,
    (value) =>
      Array.isArray(value) && value.every((name) => typeof name === "string")
        ? (value as string[])
        : null,
  );
