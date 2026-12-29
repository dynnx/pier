import { hasLeftOutForSize, type Backup } from "@/lib/backup";

type Translate = (text: string) => string;

function unreadLists({ unread = [] }: Backup, t: Translate): string {
  const themes = unread.includes("themes");
  const music = unread.includes("music");
  if (themes && music)
    return t(
      "Some of your themes and Music lists may be missing from the file, because they could not be read.",
    );
  if (themes)
    return t("Some of your themes may be missing from the file, because they could not be read.");
  if (music)
    return t(
      "Some of your Music lists may be missing from the file, because they could not be read.",
    );
  return "";
}

/** What to tell the person about a file they just made, or "" when everything went along. */
export function backupMissing(backup: Backup, t: Translate): string {
  const size = hasLeftOutForSize(backup)
    ? t("Some pictures, fonts, avatar packs or extensions were too big and are not in the file.")
    : "";
  const songs = backup.songsLeftOut
    ? t("Songs whose address contains a private key are left out of this file.")
    : "";
  return [unreadLists(backup, t), songs, size].filter(Boolean).join(" ");
}
