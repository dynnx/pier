import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { osClass } from "@/lib/platform";
import {
  onSaveNews,
  saveEngine,
  type SaveElsewhere,
  type SaveOverview,
  type SaveProfile,
  type SaveSettings,
} from "@/lib/games/save-engine";
import { githubProblemKey, saveProblemKey } from "@/lib/games/save-view";

export const savesAvailable = () => isTauri() && ["windows", "macos", "linux"].includes(osClass());

/** Asks for the folder in the system's own window. Null when it was closed. */
export async function pickSaveFolder(title: string, defaultPath?: string) {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await open({ directory: true, multiple: false, title, defaultPath });
  return typeof path === "string" ? path : null;
}

/** Runs `change` after news for this profile or for everyone (no profile), at most once every half second. */
export function useSaveNews(profile: string, change: (gameId?: string) => void) {
  const run = useRef(change);
  run.current = change;
  useEffect(() => {
    if (!savesAvailable()) return;
    let live = true,
      timer: ReturnType<typeof setTimeout> | undefined,
      only: string | undefined | null = null;
    const stop = onSaveNews((news) => {
      if (!live || (news.profile && news.profile !== profile)) return;
      only = only === null || only === news.gameId ? news.gameId : undefined;
      timer ??= setTimeout(() => {
        const gameId = only ?? undefined;
        timer = undefined;
        only = null;
        run.current(gameId);
      }, 500);
    }).catch(() => () => {});
    return () => {
      live = false;
      clearTimeout(timer);
      void stop.then((unlisten) => unlisten());
    };
  }, [profile]);
}

export function useSaveOverview(profile: SaveProfile, active = true, others = true) {
  const available = savesAvailable();
  const [data, setData] = useState<{ profile: string; value: SaveOverview } | null>(null),
    [elsewhere, setElsewhere] = useState<{ profile: string; value: SaveElsewhere } | null>(null);
  const [error, setError] = useState(""),
    [failed, setFailed] = useState(""),
    [busy, setBusy] = useState<string | null>(null);
  const owner = useRef(profile.id),
    serial = useRef(0),
    unread = useRef(false),
    working = useRef(false),
    live = useRef(true);
  owner.current = profile.id;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const refresh = useCallback(async () => {
    if (!available) return;
    const request = ++serial.current;
    const current = () =>
      live.current && request === serial.current && owner.current === profile.id;
    try {
      const value = await saveEngine.overview(profile);
      if (!current()) return;
      setData({ profile: profile.id, value });
      if (unread.current) setError("");
      unread.current = false;
    } catch (error) {
      if (!current()) return;
      unread.current = true;
      setFailed("");
      setError(saveProblemKey(error));
    }
  }, [available, profile]);
  // A server may take a few seconds to answer, so the page never waits for this one.
  const lookElsewhere = useCallback(async () => {
    if (!available) return;
    const value = await saveEngine.elsewhere(profile).catch(() => null);
    if (value && live.current && owner.current === profile.id)
      setElsewhere({ profile: profile.id, value });
  }, [available, profile]);
  useEffect(() => {
    if (!active) return;
    setError("");
    void refresh();
    if (others) void lookElsewhere();
  }, [active, others, refresh, lookElsewhere]);
  useSaveNews(profile.id, () => {
    if (active) void refresh();
  });

  const run = async (name: string, change: () => Promise<unknown>) => {
    if (working.current) return false;
    working.current = true;
    setBusy(name);
    setError("");
    try {
      await change();
      return true;
    } catch (error) {
      if (live.current && owner.current === profile.id) {
        setFailed(name);
        setError(name === "github" ? githubProblemKey(error) : saveProblemKey(error));
      }
      return false;
    } finally {
      working.current = false;
      if (live.current) setBusy(null);
      await refresh();
    }
  };
  const overview = data?.profile === profile.id ? data.value : null;
  // Once GitHub answers, games of other computers may be found there.
  const reached = overview?.github?.state === "ready";
  useEffect(() => {
    if (active && others && reached) void lookElsewhere();
  }, [active, others, reached, lookElsewhere]);
  return {
    available,
    overview,
    elsewhere: elsewhere?.profile === profile.id ? elsewhere.value : null,
    error,
    /** What was tried when `error` came. */
    failed,
    busy,
    refresh,
    setSettings: (change: Partial<SaveSettings>) =>
      overview
        ? run("settings", () =>
            saveEngine.setSettings(profile, { ...overview.settings, ...change }),
          )
        : Promise.resolve(false),
    addPlace: (path: string) =>
      run("place", async () => {
        await saveEngine.addPlace(profile, path);
        void lookElsewhere();
      }),
    removePlace: (id: string) => run("place", () => saveEngine.removePlace(profile, id)),
    retryPlaces: () =>
      run("retry", async () => {
        await saveEngine.retryPlaces(profile);
        void lookElsewhere();
      }),
    connectGithub: () => run("github", () => saveEngine.connectGithub(profile)),
    disconnectGithub: () => run("github", () => saveEngine.disconnectGithub(profile)),
    refreshList: () => run("list", saveEngine.refreshList),
  };
}
