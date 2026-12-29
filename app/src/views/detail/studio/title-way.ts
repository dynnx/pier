import { useCallback } from "react";
import { useSettings, type Settings } from "@/lib/settings";
import { useMediaQuery } from "@/lib/use-media-query";
import { useView, type Frame } from "@/lib/view";

/** Under this a pop-out would leave only a thin edge of the page around it. */
const NO_ROOM = "(max-width: 899px)";

function hasPageUnder(kinds: Frame["kind"][]): boolean {
  let i = kinds.length;
  while (i > 0 && kinds[i - 1] === "meta") i--;
  return i > 0;
}

/**
 * How titles open: "Open titles as" in Settings, as far as there is a page to float over and room
 * for it. `setWay` changes that same setting.
 */
export function useTitleWay(): {
  /** The title fills the window. */
  page: boolean;
  /** Both ways are possible here, so a button to change it makes sense. */
  canFloat: boolean;
  setWay: (way: Settings["openTitlesAs"]) => void;
} {
  const { stackKinds } = useView();
  const { settings, update } = useSettings();
  const narrow = useMediaQuery(NO_ROOM);
  const canFloat = hasPageUnder(stackKinds) && !narrow;
  const setWay = useCallback(
    (openTitlesAs: Settings["openTitlesAs"]) =>
      update({ openTitlesAs, openTitlesSaid: openTitlesAs }),
    [update],
  );
  return { page: !canFloat || settings.openTitlesAs === "page", canFloat, setWay };
}
