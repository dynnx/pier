import { childIsOpen } from "@/lib/child-open";
import type { LocalEntry } from "@/lib/local-library";
import { episodeLabel } from "./player-src";

/** What a file on the disk is called in a list. A child reads its title, not the file's name. */
export function localFileName(entry: LocalEntry): string {
  if (!childIsOpen()) return entry.filename;
  return [entry.title, episodeLabel(entry)].filter(Boolean).join(" · ");
}
