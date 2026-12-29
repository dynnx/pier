import { memo, useEffect, useMemo, useState } from "react";
import { useAnilist } from "@/lib/anilist/provider";
import type { Meta } from "@/lib/cinemeta";
import { useT, useUiLanguage } from "@/lib/i18n";
import { useMal } from "@/lib/mal/provider";
import { usePublicMetaDb } from "@/lib/publicmetadb/provider";
import { type Recap, agoLong, longBreak, PAGE_BREAK_DAYS } from "@/lib/recap/build";
import { lastSeenAt } from "@/lib/recap/load";
import { useSettings } from "@/lib/settings";
import { useSimkl } from "@/lib/simkl/provider";
import { useTrakt } from "@/lib/trakt/provider";
import { episodeLabel, RecapDialog } from "./recap-dialog";
import { useRecap } from "./use-recap";

export type RecapLineProps = {
  meta: Meta;
  name: string;
  /** The anime entry behind the page, or the show itself. */
  entryId: string;
  imdbId: string | null;
  authKey: string | null;
  /** The episode the page's own button goes on with. */
  goingSeason?: number;
  goingEpisode?: number;
  /** When the account last saw this show played, or 0. */
  accountSeenAt: number;
};

/** The recap a show's page offers, or null: only after a long time away. */
export function useRecapLine({
  meta,
  entryId,
  imdbId,
  authKey,
  goingSeason,
  goingEpisode,
  accountSeenAt,
}: Omit<RecapLineProps, "name">): { recap: Recap; last: number } | null {
  const on = useSettings().settings.recapOffers;
  const [waited, setWaited] = useState(false);
  const here = useMemo(
    () => Math.max(accountSeenAt, lastSeenAt([meta.id, entryId, imdbId])),
    [accountSeenAt, meta.id, entryId, imdbId],
  );
  // The page itself comes first.
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), 600);
    return () => window.clearTimeout(timer);
  }, []);
  // A list service knows what was seen, but not when: then the line shows without a time.
  const lists = [
    useTrakt().isConnected,
    useSimkl().isConnected,
    usePublicMetaDb().isConnected,
    useAnilist().isConnected,
    useMal().isConnected,
  ];
  const elsewhere = lists.some(Boolean);
  const away = (at: number) => (at ? longBreak(at, PAGE_BREAK_DAYS) : elsewhere);
  const going = useMemo(
    () =>
      goingSeason != null && goingEpisode != null
        ? { season: goingSeason, episode: goingEpisode }
        : null,
    [goingSeason, goingEpisode],
  );
  const { recap, ids } = useRecap({
    meta,
    id: entryId,
    imdbId,
    authKey,
    going,
    strict: false,
    enabled: on && waited && (away(here) || /^(?:kitsu|mal|anilist|anidb):/.test(entryId)),
  });
  // Another season of the anime may have been watched last week.
  const last = Math.max(here, lastSeenAt(ids));
  return recap && away(last) ? { recap, last } : null;
}

/** On a show's page, above the episodes: one quiet line, only after a long time away. */
export const RecapLine = memo(function RecapLine(props: RecapLineProps) {
  const t = useT();
  const lang = useUiLanguage();
  const [open, setOpen] = useState(false);
  const offer = useRecapLine(props);
  if (!offer) return null;
  const { recap, last } = offer;
  return (
    <div
      data-recap-line=""
      className="-my-3 flex [.studio-full-body_&]:-mb-4 [.studio-full-body_&]:mt-1"
    >
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group -mx-3 flex min-h-11 min-w-0 items-baseline gap-3 rounded-xl px-3 py-2 text-start transition-colors hover:bg-ink/5 focus-visible:bg-ink/5"
      >
        <span className="shrink-0 text-[17px] font-semibold text-ink">{t("Catch me up")}</span>
        <span className="min-w-0 truncate text-[14px] text-ink-muted group-hover:text-ink">
          {t("Up to {episode}", { episode: episodeLabel(t, recap.upTo) })}
          {last > 0 && ` · ${agoLong(last, lang)}`}
        </span>
      </button>
      {open && (
        <RecapDialog
          id={props.entryId}
          name={props.name}
          recap={recap}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
});
