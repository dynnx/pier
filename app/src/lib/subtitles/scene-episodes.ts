import type { LocalEntry } from "@/lib/local-library";
import type { PlayEpisode } from "@/lib/view";
import { decodeSubtitleBytes } from "./encoding";
import { parseSubtitle } from "./parser";
import { SUBTITLE_PREPARATION_LIMITS } from "./prepare";
import { readNonNetworkSubtitleBytes } from "./save-to-disk";
import { buildSceneIndex, searchScenes, type SceneHit, type SceneIndex } from "./scene-search";

export type EpisodeFile = { season: number; episode: number; path: string; lang?: string };
export type EpisodeScenes = { season: number; episode: number; index: SceneIndex };
export type EpisodeHits = { season: number; episode: number; hits: SceneHit[] };

const MOST_FILES = 60;
const AT_ONCE = 4;
const TEXT_FILE = /\.(srt|vtt|ass|ssa)$/i;

/** Subtitle files of the show's other episodes that are on this device already. */
export function episodeSubtitleFiles(
  current: PlayEpisode,
  remembered: readonly EpisodeFile[],
  library: readonly Pick<LocalEntry, "season" | "episode" | "subtitlePaths">[],
): EpisodeFile[] {
  // An anime part can count otherwise than the files do: then a file could name the wrong episode.
  const sameCount =
    (current.imdbSeason ?? current.season) === current.season &&
    (current.imdbEpisode ?? current.episode) === current.episode;
  const files = [
    ...remembered,
    ...(sameCount ? library : []).flatMap(({ season, episode, subtitlePaths }) =>
      season == null || episode == null
        ? []
        : (subtitlePaths ?? []).map((path) => ({ season, episode, path })),
    ),
  ];
  const seen = new Set<string>();
  return files
    .filter((file) => {
      const key = `${file.season}|${file.episode}|${file.path}`;
      if (
        seen.has(key) ||
        !TEXT_FILE.test(file.path) ||
        !Number.isFinite(file.season) ||
        !Number.isFinite(file.episode) ||
        (file.season === current.season && file.episode === current.episode)
      )
        return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => distance(a, current) - distance(b, current))
    .slice(0, MOST_FILES);
}

const distance = (file: EpisodeFile, current: PlayEpisode) =>
  Math.abs((file.season - current.season) * 1000 + (file.episode - current.episode));

async function readFile(path: string, lang?: string): Promise<SceneIndex | null> {
  const bytes = await readNonNetworkSubtitleBytes(
    path,
    SUBTITLE_PREPARATION_LIMITS.subtitleFileBytes,
  );
  const cues = parseSubtitle(decodeSubtitleBytes(bytes, { lang }));
  return cues.length > 0 ? buildSceneIndex(cues) : null;
}

/** Reads them a few at a time. A file that is gone or broken is left out. */
export async function loadEpisodeScenes(
  files: readonly EpisodeFile[],
  { stopped, read = readFile }: { stopped: () => boolean; read?: typeof readFile },
): Promise<EpisodeScenes[]> {
  const found: Array<EpisodeScenes | null> = files.map(() => null);
  let next = 0;
  const work = async () => {
    while (next < files.length && !stopped()) {
      const at = next++;
      const { season, episode, path, lang } = files[at];
      const index = await read(path, lang).catch(() => null);
      if (index) found[at] = { season, episode, index };
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return found.filter((one) => one !== null);
}

const MOST_EPISODES = 30;
const PER_EPISODE = 5;

/** One group an episode, in the show's order. Two languages of one episode count once. */
export function searchEpisodes(scenes: readonly EpisodeScenes[], query: string): EpisodeHits[] {
  const best = new Map<string, EpisodeHits>();
  for (const { season, episode, index } of scenes) {
    const { hits, loose } = searchScenes(index, query, { limit: PER_EPISODE });
    // Only a real find is worth leaving this episode for.
    if (loose || hits.length === 0) continue;
    const key = `${season}|${episode}`;
    const before = best.get(key);
    const top = (list: SceneHit[]) => Math.max(...list.map((hit) => hit.score));
    if (!before || top(hits) > top(before.hits)) best.set(key, { season, episode, hits });
  }
  return [...best.values()]
    .sort((a, b) => a.season - b.season || a.episode - b.episode)
    .slice(0, MOST_EPISODES);
}
