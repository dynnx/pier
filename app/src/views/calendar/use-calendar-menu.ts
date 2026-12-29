import { useEpisodeMenu } from "@/components/context-menu/episode-target";
import { todayLocalISO, type CalendarItem } from "@/lib/calendar";
import { useCardMenu, type ContextMenuTarget } from "@/lib/context-menu";
import { calendarEpisodeHint, calendarToMeta } from "./utils";

export const calendarItemOut = (item: CalendarItem, now = Date.now()): boolean =>
  item.releaseAtMs != null ? item.releaseAtMs <= now : item.releaseDate <= todayLocalISO();

/**
 * Whether the entry names the season it really belongs to. The anime lists count every sequel as
 * season 1 of its own entry, so playing or marking from here could land on the first season.
 */
export const calendarEpisodeExact = (item: CalendarItem): boolean =>
  !/^(kitsu|mal|anilist|anidb):/.test(item.id);

/** The usual title menu for a day's entry. Games keep to their own page. */
export function useCalendarMenu(
  item: CalendarItem,
  onOpen: (item: CalendarItem) => void,
  beforePlay?: () => void,
) {
  const menu = useCardMenu();
  const episodeMenu = useEpisodeMenu();
  if (item.kind === "game" || (item.kind === "chapter" && !item.refId)) return undefined;
  return menu((): ContextMenuTarget => {
    if (item.kind === "chapter")
      return { kind: "manga", id: item.refId!, title: item.name, cover: item.poster ?? undefined };
    const meta = calendarToMeta(item);
    const episode = calendarEpisodeHint(item);
    const openDetails = () => onOpen(item);
    return episode
      ? episodeMenu({
          meta,
          episode,
          out: calendarItemOut(item) && calendarEpisodeExact(item),
          openDetails,
          beforePlay,
        })
      : { kind: "meta", meta, openDetails };
  });
}
