import { emitPlaybackToast } from "@/components/lists/list-toast";
import { t } from "@/lib/i18n";
import { mediaServerItems } from "./index-store";
import { seasonUnknown, serverItemsToPlay } from "./selectors";
import type { MediaServerItem } from "./types";

type Asked = Parameters<typeof serverItemsToPlay> extends [unknown, ...infer Rest] ? Rest : never;

/** What the own servers have of this. Says so when only the season isn't known. */
export async function findOnServers(...asked: Asked): Promise<MediaServerItem[]> {
  const items = await mediaServerItems();
  if (seasonUnknown(items, ...asked))
    emitPlaybackToast(t("Pier couldn't tell which season this is"));
  return serverItemsToPlay(items, ...asked);
}
