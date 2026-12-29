import type { PlayEpisode } from "@/lib/view";

type Numbered = Pick<PlayEpisode, "season" | "episode"> &
  Partial<Pick<PlayEpisode, "imdbSeason" | "imdbEpisode" | "kitsuStreamId" | "sourceMetaId">>;

const ANIME_ENTRY = /^(kitsu|mal|anilist|anidb):/;

/**
 * The season and number a server files an episode under. Anime lists count each season by itself
 * from 1, so without the show's own numbers nobody knows which episode it is: null then.
 */
export function shownEpisode(
  metaId: string,
  episode: Numbered,
): { season: number; episode: number } | null {
  if (episode.imdbSeason != null && episode.imdbEpisode != null)
    return { season: episode.imdbSeason, episode: episode.imdbEpisode };
  const byItself = [metaId, episode.sourceMetaId, episode.kitsuStreamId].some(
    (id) => !!id && ANIME_ENTRY.test(id),
  );
  // A later season number is the show's own already.
  if (byItself && (ANIME_ENTRY.test(metaId) || episode.season <= 1)) return null;
  return { season: episode.season, episode: episode.episode };
}
