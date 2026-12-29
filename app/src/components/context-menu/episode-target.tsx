import { useMemo } from "react";
import { Share2, X } from "lucide-react";
import { copyText } from "@/components/player/copy-link-button";
import { emitListToast } from "@/components/lists/list-toast";
import { Play } from "@/components/icons/play-filled";
import type { Meta } from "@/lib/cinemeta";
import type { ContextMenuTarget } from "@/lib/context-menu";
import { resolveCwAnimePlayEpisode } from "@/lib/cw-anime-play";
import { shareDeepLink } from "@/lib/deep-link";
import { useT } from "@/lib/i18n";
import { useLocalAwareSeriesPlay } from "@/lib/local-library/use-series-play";
import { captureMembershipProfile, isMembershipProfileCurrent } from "@/lib/membership-operations";
import type { NewEpisode } from "@/lib/new-episodes";
import { autoPlaysEpisode } from "@/lib/season-lock";
import { useSettings } from "@/lib/settings";
import type { PlayEpisode } from "@/lib/view";

type MetaTarget = Extract<ContextMenuTarget, { kind: "meta" }>;

export type EpisodeMenu = {
  meta: Meta;
  episode: PlayEpisode;
  /** Already out. Before that there is nothing to play or to mark, only the show itself. */
  out: boolean;
  openDetails: () => void;
  /** Takes this card off its row. */
  onDismiss?: () => void;
  /** Runs before playing starts, such as closing the window the card sits in. */
  beforePlay?: () => void;
};

export const newEpisodeMeta = (ep: NewEpisode): Meta => ({
  id: ep.seriesId,
  type: "series",
  name: ep.seriesName,
  poster: ep.poster ?? undefined,
});

export const newEpisodePlay = (ep: NewEpisode): PlayEpisode => ({
  season: ep.season,
  episode: ep.episode,
  name: ep.title || undefined,
  still: ep.still ?? undefined,
});

/** The usual title menu, for a card that stands for one episode of a show. */
export function episodeMenuTarget(
  card: EpisodeMenu,
  t: (key: string) => string,
  play: (meta: Meta, episode: PlayEpisode) => void | Promise<void>,
): MetaTarget {
  const { meta, episode, out, onDismiss } = card;
  const profile = captureMembershipProfile();
  const isValid = () => isMembershipProfileCurrent(profile);
  const place = `${meta.id}:${episode.season}:${episode.episode}`;
  return {
    kind: "meta",
    meta,
    openDetails: card.openDetails,
    ...(out
      ? {
          episode,
          watchScope: "episode" as const,
          primary: {
            isValid,
            actions: () => [
              {
                id: `episode:play:${place}`,
                label: t("Play episode"),
                icon: <Play size={14} />,
                restoreFocus: false,
                run: () => {
                  card.beforePlay?.();
                  return play(meta, episode);
                },
              },
            ],
          },
        }
      : {}),
    extra: {
      isValid,
      actions: () => [
        {
          id: `episode:share:${meta.id}`,
          label: t("Share as link"),
          icon: <Share2 size={14} strokeWidth={2} />,
          run: async () => {
            if (!(await copyText(shareDeepLink(meta.type, meta.id))))
              throw new Error("Could not complete this action.");
            emitListToast(t("Link copied"));
          },
        },
        ...(onDismiss
          ? [
              {
                id: `episode:dismiss:${place}`,
                label: t("Dismiss"),
                icon: <X size={14} strokeWidth={2.2} />,
                restoreFocus: false,
                run: onDismiss,
              },
            ]
          : []),
      ],
    },
  };
}

export function useEpisodeMenu(): (card: EpisodeMenu) => ContextMenuTarget {
  const t = useT();
  const { settings } = useSettings();
  const play = useLocalAwareSeriesPlay();
  return useMemo(
    () => (card) =>
      episodeMenuTarget(card, t, async (meta, episode) => {
        const profile = captureMembershipProfile();
        // A split anime plays from the entry that aired this season, like Continue Watching does.
        const anime = await resolveCwAnimePlayEpisode({
          metaId: meta.id,
          season: episode.season,
          episode: episode.episode,
          name: episode.name,
        }).catch(() => null);
        if (!isMembershipProfileCurrent(profile)) return;
        await play({
          meta,
          episode: anime ?? episode,
          opts: { autoPlay: autoPlaysEpisode(settings, meta, episode.season) },
        });
      }),
    [t, settings, play],
  );
}
