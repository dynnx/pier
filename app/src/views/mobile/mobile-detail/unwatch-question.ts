import type { Meta } from "@/lib/cinemeta";
import { confirmAction } from "@/lib/confirm-action";
import { t } from "@/lib/i18n";
import { askMovieUnwatch } from "@/lib/movie-unwatch-question";

const ANIME_ID = /^(kitsu|mal|anilist|anidb):/;

/**
 * One tap on "Watched" takes the ticks off a whole show, or a film out of the Simkl library,
 * so the phone asks first.
 */
export async function askUnwatch({
  meta,
  title,
  imdbId,
  simkl,
}: {
  meta: Meta;
  title: string;
  imdbId?: string | null;
  simkl: boolean;
}): Promise<boolean> {
  const name = title || meta.name;
  if (meta.type === "movie") return simkl ? askMovieUnwatch(name) : true;
  const parts = [t("This marks every episode of {show} as unwatched.", { show: name })];
  // The computer sends Simkl nothing for an anime it only knows through IMDb.
  const anime = meta.type === "anime" || ANIME_ID.test(meta.id);
  if (simkl && !(anime && imdbId))
    parts.push(t("It also removes these episodes from your Simkl history."));
  return confirmAction({
    title: t("Unwatch the whole show?"),
    message: parts.join(" ").replace(/。 /g, "。"),
    confirmLabel: t("Mark as unwatched"),
    destructive: true,
  });
}
