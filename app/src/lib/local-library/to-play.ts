import { readLocalLibrary, type LocalEntry } from "@/lib/local-library";
import { sameName, type Named, type Playing } from "@/lib/media-server/selectors";
import { shownEpisode } from "@/lib/media-server/shown-episode";
import { releaseYear } from "@/lib/release-info";
import { parseEpisodeSpan } from "@/lib/episode-span";
import type { PlayEpisode, PlayerSrc } from "@/lib/view";
import { findLocalEpisodeVersions } from "./versions";

/**
 * The files of the episode that is about to play, best first. As with an own server, an episode of
 * an anime list whose season nobody knows plays only when the show's name and year make it certain.
 */
export function localEpisodesToPlay(
  meta: Named,
  episode: Playing,
  tmdbId?: number | null,
  imdbId?: string | null,
): LocalEntry[] {
  const shown = shownEpisode(meta.id, episode);
  if (shown) return findLocalEpisodeVersions(shown.season, shown.episode, tmdbId, imdbId);
  const year = releaseYear(meta.releaseInfo || meta.releaseDate);
  const seasons = new Set(
    readLocalLibrary()
      .filter(
        (entry) =>
          entry.type === "show" &&
          ((tmdbId != null && entry.tmdbId === tmdbId) ||
            (imdbId != null && entry.imdbId === imdbId)),
      )
      .map((entry) => (sameName(entry, meta) && entry.year === year ? entry.season : null)),
  );
  seasons.delete(0);
  if (seasons.size !== 1 || !seasons.has(1)) return [];
  return findLocalEpisodeVersions(1, episode.episode, tmdbId, imdbId);
}

const lastIn = (file: LocalEntry) =>
  file.episodeEnd ?? parseEpisodeSpan(file.filename)?.episodeEnd ?? file.episode ?? 0;

/**
 * The numbers on the file of an episode that comes before or after the file that plays. Null when
 * the files of another part have the same name and nobody knows which season that part is.
 */
export function numbersOnFile(
  meta: PlayerSrc["meta"],
  episode: PlayEpisode,
  src: PlayerSrc,
  files: LocalEntry[],
): { season: number; episode: number } | null {
  const shown = shownEpisode(meta.id, episode);
  if (shown) return shown;
  // Nobody knows the show's own season: the file that plays tells it for its own list.
  const named = ({ name }: { name: string }) => name.trim().toLowerCase();
  if (meta.id !== src.meta.id && named(meta) === named(src.meta)) return null;
  const playing = meta.id === src.meta.id ? files.find((file) => file.path === src.url) : undefined;
  if (playing?.season == null) return { season: episode.season, episode: episode.episode };
  const start = src.episodeSpan?.episode ?? src.episode?.episode ?? 0;
  return { season: playing.season, episode: episode.episode - start + (playing.episode ?? 0) };
}

/** The files before and after the one that plays, by their own numbers. */
export function filesAround(
  src: PlayerSrc,
  files: LocalEntry[],
): { prev: PlayEpisode | null; next: PlayEpisode | null } {
  const now = src.episode;
  if (!now) return { prev: null, next: null };
  const shown = shownEpisode(src.meta.id, now) ?? now;
  const playing =
    files.find((file) => file.path === src.url) ??
    files.find(
      (file) =>
        file.season === shown.season &&
        (file.episode ?? 0) <= shown.episode &&
        lastIn(file) >= shown.episode,
    );
  if (playing?.season == null || playing.episode == null) return { prev: null, next: null };
  const order = (a: LocalEntry, season: number, episode: number) =>
    (a.season ?? 0) - season || (a.episode ?? 0) - episode;
  const { season, episode } = playing;
  const next = files.find((file) => order(file, season, lastIn(playing)) > 0);
  const prev = files.filter((file) => order(file, season, episode) < 0).pop();
  const counted = (file: LocalEntry | undefined): PlayEpisode | null =>
    file?.season != null && file.episode != null
      ? { season: file.season, episode: file.episode }
      : null;
  return { prev: counted(prev), next: counted(next) };
}
