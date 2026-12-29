import { RECOMMENDED_CHECKED, RECOMMENDED_GAMES, type RecommendedFile } from "./recommended-games";
import { parseSourceManifest, SOURCE_SCHEMA, type GameSource, type SourceManifest } from "./sources";
import { downloadFilename, transferBytes } from "./transfers";

// These lists ship with the app. `.invalid` can never belong to anybody, so an app that doesn't
// know them asks no server either.
const BASE = "https://pier.invalid/recommended/";
const LISTS = [
  { id: "strategy", name: "Open-source strategy" },
  { id: "action", name: "Open-source racing and action" },
  { id: "worlds", name: "Open-source worlds and role-playing" },
  { id: "classics", name: "Free classics" },
] as const;

export const RECOMMENDED_SOURCES = LISTS.map(({ id, name }) => {
  const games = RECOMMENDED_GAMES.filter((game) => game.list === id);
  return {
    id,
    name,
    url: BASE + id,
    note: `games.sources.recommended.${id}`,
    games: games.map((game) => game.title),
  };
});
/** Shops and sites with free games but no open download address: these only open in the browser. */
export const RECOMMENDED_PAGES = [
  { name: "itch.io", url: "https://itch.io/games/free" },
  { name: "GOG", url: "https://www.gog.com/en/partner/free_games" },
  { name: "Epic Games Store", url: "https://store.epicgames.com/en-US/free-games" },
];

export const isRecommendedSource = (url?: string) => !!url?.startsWith(BASE);

/** An added list is as old as the app that added it, until it is read again. */
export const recommendedNeedsRefresh = (source: GameSource) =>
  source.enabled && isRecommendedSource(source.url) && source.checkedAt < RECOMMENDED_CHECKED;

const size = (files: RecommendedFile[]) => transferBytes(files[0].bytes);

export function recommendedManifest(url: string): SourceManifest | undefined {
  const list = RECOMMENDED_SOURCES.find((item) => item.url === url);
  if (!list) return;
  return parseSourceManifest({
    schema: SOURCE_SCHEMA,
    name: list.name,
    items: RECOMMENDED_GAMES.filter((game) => game.list === list.id).flatMap((game) =>
      ([["Windows", game.windows] as const, ["macOS", game.mac] as const])
        .filter(([, files]) => files.length)
        .map(([platform, files]) => ({
          id: `${game.id}-${platform.toLowerCase()}`,
          title: game.title,
          game: { platform },
          version: game.version,
          license: game.license,
          date: game.date,
          sourcePage: game.page,
          fileSize: size(files),
          files: files.map((file) => ({
            name: downloadFilename(file.url),
            url: file.url,
            kind: "direct",
            sizeBytes: file.bytes,
            sha256: file.sha256,
          })),
        })),
    ),
  });
}
