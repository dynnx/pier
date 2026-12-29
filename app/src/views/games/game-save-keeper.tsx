import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emulationKey, readEmulation } from "@/lib/games/emulation";
import { quickLibrary } from "@/lib/games/quick-library";
import { readCustomLibrary } from "@/lib/games/custom-library";
import { saveEngine } from "@/lib/games/save-engine";
import {
  adoptOldFolders,
  keepUnseen,
  readHandedGames,
  readSaveExtras,
  saveLibrary,
  writeHandedGames,
} from "@/lib/games/save-library";
import { savesAvailable, useSaveNews } from "@/hooks/use-save-overview";
import { useSaveProfile } from "@/hooks/use-save-profile";
import { useGameAccess } from "./game-access";

/** Games added or moved while the Games page is closed are noticed after this long at most. */
const LOOK_EVERY = 10 * 60_000;
const readable = (key: string) => {
  try {
    JSON.parse(localStorage.getItem(key) ?? "null");
    return true;
  } catch {
    return false;
  }
};

/** A store that wasn't there, or couldn't tell about all of its games. */
const halfRead = (scan: { steamFound?: boolean; warnings?: string[] } | null) =>
  !scan || scan.steamFound === false || !!scan.warnings?.length;

/**
 * Tells the save engine which games there are, from the start of Pier and whether or not anyone
 * opens Games. From then on the engine looks after them by itself.
 */
export function GameSaveKeeper({
  enabled,
  gamesOpen = false,
}: {
  enabled: boolean;
  /** The Games page looks for games by itself. */
  gamesOpen?: boolean;
}) {
  const access = useGameAccess(),
    profile = useSaveProfile();
  const { library, launchers, shortcuts, customLibrary, emulation } = access;
  const [extras, setExtras] = useState(0),
    [again, setAgain] = useState(0),
    [look, setLook] = useState(0);
  // The stores are otherwise only read while Games or the dock is open.
  const stores = useRef<(() => Promise<unknown>)[]>([]);
  stores.current = [library.refresh, shortcuts.refresh, launchers.refresh];
  useEffect(() => {
    if (!enabled || gamesOpen || profile.child || !savesAvailable()) return;
    const run = () => {
      for (const store of stores.current) void store();
      setLook((n) => n + 1);
    };
    // A moment later: the stores first settle on the profile, and drop what was asked before that.
    const first = setTimeout(run, 300),
      timer = setInterval(run, LOOK_EVERY);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [enabled, gamesOpen, profile]);
  useEffect(() => {
    const changed = () => setExtras((n) => n + 1);
    window.addEventListener("harbor:save-extras", changed);
    return () => window.removeEventListener("harbor:save-extras", changed);
  }, []);
  const games = useMemo(() => {
    // Games are off for a child, so nothing here is theirs.
    if (profile.child) return [];
    let custom = customLibrary.data,
      customRead = true;
    try {
      custom = readCustomLibrary(profile.id);
    } catch {
      customRead = false;
    }
    const quick = quickLibrary(
      library.scan?.games ?? [],
      custom.games,
      readEmulation(profile.id),
      [],
      // Hidden games are games too, and the engine wants the names they came with.
      { ...access.libraryPreferences.data, entries: {} },
      launchers.scan,
      { includeHidden: true, shortcuts: shortcuts.scan?.games },
    );
    return keepUnseen(
      saveLibrary(quick, readSaveExtras(profile.id)),
      readHandedGames(profile.id),
      (origin) =>
        origin === "steam"
          ? library.error ||
            halfRead(library.scan) ||
            library.scan!.libraries.some((one) => !one.available)
          : origin === "steam-shortcut"
            ? !!shortcuts.error || halfRead(shortcuts.scan)
            : origin === "local"
              ? !customRead
              : origin === "rom"
                ? !readable(emulationKey(profile.id))
                : launchers.error || halfRead(launchers.scan),
    );
  }, [
    profile,
    extras,
    look,
    library.scan,
    library.error,
    launchers.scan,
    launchers.error,
    shortcuts.scan,
    shortcuts.error,
    customLibrary.data,
    emulation.data,
    access.libraryPreferences.data,
  ]);
  const loaded = [library, shortcuts, launchers].every((store) => store.scan || !store.available);
  const handed = useRef(""),
    refused = useRef(0);
  const adopt = useCallback(async () => {
    if (profile.child) return;
    const overview = await saveEngine.overview(profile).catch(() => null);
    if (overview)
      await adoptOldFolders(profile.id, overview.games, (id, folder) =>
        saveEngine.chooseFolders(profile, id, [folder]),
      );
  }, [profile]);
  useEffect(() => {
    // Only the profile that handed over last is watched. A child has no games of its own, so the
    // grown-up's go on being looked after.
    if (!enabled || profile.child || !savesAvailable()) return;
    // Nothing yet is not the same as no games.
    if (!games.length && !loaded) return;
    const mark = JSON.stringify([profile, games]);
    if (handed.current === mark) return;
    // The parts of the library arrive one after another.
    const timer = setTimeout(() => {
      handed.current = mark;
      void saveEngine.setLibrary(profile, games).then(
        () => {
          refused.current = 0;
          writeHandedGames(profile.id, games);
          return adopt();
        },
        () => {
          // The engine may still be opening. Asked again, less and less often.
          if (handed.current !== mark) return;
          handed.current = "";
          setTimeout(() => setAgain((n) => n + 1), Math.min(60_000, 1000 * 2 ** refused.current++));
        },
      );
    }, 1500);
    return () => clearTimeout(timer);
  }, [enabled, profile, games, loaded, adopt, again]);
  useSaveNews(profile.id, () => {
    if (enabled) void adopt();
  });
  return null;
}
