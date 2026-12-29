import { detailEditionTarget } from "./detail-edition";
import {
  atlasSavedRelease,
  steamSavedRelease,
  type SavedReleaseInfo,
  type SavedReleaseResult,
} from "./saved-releases";
import type { GameSummary } from "./types";
import { RELEASE_METADATA_FIELDS } from "./release-data";
import { parseAtlasGame } from "./igdb-data";
import { savedMetadataAt } from "./metadata-records";
import { isPierWeb } from "../web/flag";

export type SavedReleaseRequest = (
  game: GameSummary,
  signal: AbortSignal,
  force?: boolean,
) => Promise<SavedReleaseInfo | undefined>;
export const requestSavedRelease: SavedReleaseRequest = async (game, signal, force = false) => {
  const target = detailEditionTarget(game);
  signal.throwIfAborted();
  const steamId = target.id === `steam:${target.steamId}` ? target.steamId : undefined;
  // Steam refuses calls from a page in a browser. IGDB knows the same games by their Steam number.
  if (steamId && isPierWeb())
    return atlasRelease(
      `external_games.uid = "${steamId}" & external_games.external_game_source = 1`,
      undefined,
      signal,
      force,
    );
  if (target.steamId && steamId) {
    const { loadGameRelease } = await import("./catalog");
    signal.throwIfAborted();
    const detail = await loadGameRelease(target.steamId, signal, force);
    return steamSavedRelease(detail.release, detail.comingSoon, detail.cachedAt);
  }
  if (
    target.igdbId &&
    Number.isSafeInteger(target.igdbId) &&
    target.igdbId > 0 &&
    target.id === `igdb:${target.igdbId}`
  )
    return atlasRelease(`id = ${target.igdbId}`, target.igdbId, signal, force);
  return undefined;
};

async function atlasRelease(
  where: string,
  id: number | undefined,
  signal: AbortSignal,
  force: boolean,
): Promise<SavedReleaseInfo> {
  const { queryIgdb } = await import("./atlas");
  signal.throwIfAborted();
  const rows = await queryIgdb(
    `fields name,${RELEASE_METADATA_FIELDS}; where ${where}; limit 1;`,
    signal,
    force,
  );
  const raw = id ? rows.find((value) => (value as { id?: unknown }).id === id) : rows[0];
  if (!raw) throw Error("Release metadata unavailable");
  return atlasSavedRelease(parseAtlasGame(raw).releaseHistory ?? [], savedMetadataAt(rows));
}

/** Bounded batches; completion belongs to the exact saved identity, never its title. */
export async function loadSavedReleases(
  games: GameSummary[],
  signal: AbortSignal,
  onResult: (id: string, result: SavedReleaseResult) => void,
  request: SavedReleaseRequest = requestSavedRelease,
  deadline = 14_000,
  force = false,
) {
  signal.throwIfAborted();
  let next = 0;
  const worker = async () => {
    while (next < games.length && !signal.aborted) {
      const game = games[next++],
        controller = new AbortController(),
        combined = AbortSignal.any([signal, controller.signal]);
      let listener: () => void = () => {};
      const timer = setTimeout(
        () => controller.abort(new DOMException("Release deadline", "TimeoutError")),
        deadline,
      );
      try {
        const cancelled = new Promise<never>((_, reject) => {
          listener = () => reject(combined.reason);
          combined.addEventListener("abort", listener, { once: true });
        });
        const info = await Promise.race([
          Promise.resolve().then(() => {
            combined.throwIfAborted();
            return request(game, combined, force);
          }),
          cancelled,
        ]);
        if (!signal.aborted) onResult(game.id, { info, failed: false });
      } catch {
        if (!signal.aborted) onResult(game.id, { failed: true });
      } finally {
        clearTimeout(timer);
        combined.removeEventListener("abort", listener);
        controller.abort();
      }
    }
  };
  await Promise.all([worker(), worker()]);
  signal.throwIfAborted();
}
