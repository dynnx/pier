import { useCallback, useEffect, useState } from "react";
import { setSceneSearchOpener } from "@/lib/player/scene-search-state";

/** Offers "Find a scene" to the menus for as long as this player has something to search. */
export function useSceneSearchOpen(offered: boolean) {
  const [wanted, setWanted] = useState(false);
  const [hidden, hide] = useState(false);
  const available = offered && !hidden;
  useEffect(() => {
    if (!available) {
      setWanted(false);
      return;
    }
    return setSceneSearchOpener(() => setWanted(true));
  }, [available]);
  const close = useCallback(() => setWanted(false), []);
  const toggle = useCallback(() => setWanted((open) => !open), []);
  return { open: wanted && available, close, toggle: available ? toggle : undefined, hide };
}
