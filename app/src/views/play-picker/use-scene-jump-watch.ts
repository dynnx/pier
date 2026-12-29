import { useEffect } from "react";
import { cancelSceneJump } from "@/lib/player/scene-search-state";

let pickersOpen = 0;

/** Leaving the picker without playing the episode forgets the scene that was to be opened in it. */
export function useSceneJumpWatch(season?: number, episode?: number): void {
  useEffect(() => {
    pickersOpen += 1;
    return () => {
      pickersOpen -= 1;
      // Only then is it known whether a player, or the picker itself again, took this place.
      setTimeout(() => {
        if (pickersOpen === 0 && !document.querySelector("[data-harbor-player]"))
          cancelSceneJump({ season, episode });
      });
    };
  }, [season, episode]);
}
