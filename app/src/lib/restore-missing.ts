import { getUiLanguage } from "@/lib/i18n";
import { setItemWithRecovery } from "@/lib/storage-recovery";

/** What a restore can fail to put back while the rest of it goes on. */
const PARTS = {
  music: "music",
  themes: "themes",
  pictures: "pictures",
  fonts: "fonts",
  avatars: "avatars",
  extensions: "extensions",
  signIns: "sign-ins",
  taste: "what Pier learned about your taste",
  lists: "some lists and other saved data",
} as const;
type Missing = keyof typeof PARTS;
/** What to say after a restore: what is missing, and where the device kept another account than the file's. */
export type RestorePart = Missing | `stays:${string}`;

const STAYS = "stays:";
export const stays = (service: string): RestorePart => `${STAYS}${service}`;

type Translate = (text: string, vars?: Record<string, string>) => string;

/** One sentence, or "" when everything was put back. */
export function restoreMissing(parts: Iterable<RestorePart>, t: Translate): string {
  const missing = new Set(parts);
  const names = (Object.keys(PARTS) as Missing[])
    .filter((part) => missing.has(part))
    .map((part) => t(PARTS[part]));
  if (names.length === 0) return "";
  return t("The backup is restored, but this could not be put back: {parts}.", {
    parts: new Intl.ListFormat(getUiLanguage(), { type: "conjunction" }).format(names),
  });
}

/** All there is to say, one line each. */
export function restoreLines(parts: Iterable<RestorePart>, t: Translate): string[] {
  const all = [...new Set(parts)];
  const own = all.filter((part) => part.startsWith(STAYS)).map((part) => part.slice(STAYS.length));
  return [
    restoreMissing(all, t),
    ...own.map((service) =>
      t(
        "This device stayed signed in to its own {service} account. To use the one from the backup, sign out of {service} first, then restore again.",
        { service },
      ),
    ),
  ].filter(Boolean);
}

/** Not named "harbor.", so no backup holds it. */
const NOTE = "pier.restore.missing.v1";

/** For a restore that was finished while the app started, when no page was there to say it. */
export function keepRestoreNote(parts: RestorePart[]): void {
  try {
    if (parts.length === 0) localStorage.removeItem(NOTE);
    else setItemWithRecovery(NOTE, JSON.stringify(parts));
  } catch {
    // The restore itself matters more.
  }
}

export function readRestoreNote(): RestorePart[] {
  try {
    const parts: unknown = JSON.parse(localStorage.getItem(NOTE) ?? "[]");
    return Array.isArray(parts)
      ? parts.filter((part) => Object.hasOwn(PARTS, part) || String(part).startsWith(STAYS))
      : [];
  } catch {
    return [];
  }
}
