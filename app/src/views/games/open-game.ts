import { useCallback } from "react";
import { useInstallFeatures } from "@/lib/features/install";
import type { GameSummary } from "@/lib/games/types";
import { openUrl } from "@/lib/window";
import { useOptionalGameAccess } from "./game-access";

/** Where a game is shown when Pier has no Games page of its own, as in a browser. */
export function gameWebPage(game: Pick<GameSummary, "steamId" | "name">): string {
  return game.steamId
    ? `https://store.steampowered.com/app/${game.steamId}/`
    : `https://www.igdb.com/search?type=1&q=${encodeURIComponent(game.name)}`;
}

/** Opens a game in the Games page, or on the web where there is none. */
export function useOpenGame(): (game: GameSummary, origin?: HTMLElement) => void {
  const access = useOptionalGameAccess();
  const { games } = useInstallFeatures();
  return useCallback(
    (game, origin) => {
      if (games) access?.navigate({ game }, origin);
      else openUrl(gameWebPage(game));
    },
    [access, games],
  );
}
