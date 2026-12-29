import { useCallback, useEffect, useRef, useState } from "react";
import {
  onSaveWork,
  saveEngine,
  type SaveBackup,
  type SaveFolderChoice,
  type SaveGameStatus,
  type SaveOverview,
  type SavePlan,
  type SaveProfile,
  type SaveReceipt,
  type SaveTarget,
  type SaveWork,
} from "@/lib/games/save-engine";
import { readSaveFolders } from "@/lib/games/saves";
import { saveProblemKey } from "@/lib/games/save-view";
import { savesAvailable, useSaveNews } from "./use-save-overview";

const PAGE = 200;
export type SaveTask =
  | "backup"
  | "plan"
  | "restore"
  | "folders"
  | "game"
  | "keep"
  | "export"
  | "delete";
export type SaveDone = { key: string; vars?: Record<string, string> };

/** The older manual backups of this game, wherever they were kept. */
function oldVault(profile: string, target: SaveTarget) {
  if (!target.gameId || target.owner) return "";
  try {
    return readSaveFolders(profile, target.gameId).vault;
  } catch {
    return "";
  }
}

/** One game: its backups, and everything that can be done with them. */
export function useGameSaveBackups(profile: SaveProfile, target: SaveTarget) {
  const available = savesAvailable();
  const { gameId, key, owner } = target;
  const wanted = useRef(target);
  wanted.current = target;
  const [overview, setOverview] = useState<SaveOverview | null>(null),
    [backups, setBackups] = useState<SaveBackup[]>([]),
    [away, setAway] = useState<string[]>([]),
    [damaged, setDamaged] = useState(0);
  const [loading, setLoading] = useState(available),
    [busy, setBusy] = useState<SaveTask | null>(null),
    [work, setWork] = useState<SaveWork | null>(null);
  const [plan, setPlan] = useState<SavePlan | null>(null),
    [choices, setChoices] = useState<SaveFolderChoice[]>([]),
    [receipt, setReceipt] = useState<SaveReceipt | null>(null);
  const [error, setError] = useState(""),
    [done, setDone] = useState<SaveDone | null>(null);
  const live = useRef(true),
    serial = useRef(0),
    unread = useRef(false),
    operation = useRef("");

  const refresh = useCallback(async () => {
    if (!available) return;
    const request = ++serial.current;
    const current = () => live.current && request === serial.current;
    const goal = { gameId, key, owner },
      vault = oldVault(profile.id, goal);
    try {
      const value = await saveEngine.overview(profile);
      if (!current()) return;
      setOverview(value);
      if (unread.current) setError("");
      unread.current = false;
      const items: SaveBackup[] = [];
      for (;;) {
        const page = await saveEngine.list(profile, goal, items.length, PAGE, vault);
        if (!current()) return;
        const known = new Set(items.map((one) => one.id));
        items.push(...page.items.filter((one) => !known.has(one.id)));
        const last = !page.items.length || items.length >= page.total;
        // The first page is on screen at once, also when thousands follow.
        if (items.length <= PAGE || last) {
          setBackups([...items]);
          setAway(page.away);
          setDamaged(page.damaged);
          setLoading(false);
        }
        if (last) return;
      }
    } catch (error) {
      if (!current()) return;
      setLoading(false);
      unread.current = true;
      setError(saveProblemKey(error));
    }
  }, [available, profile, gameId, key, owner]);

  useEffect(() => {
    live.current = true;
    setBackups([]);
    setLoading(available);
    void refresh();
    const stop = available
      ? onSaveWork((value) => {
          if (live.current && value.operationId === operation.current) setWork(value);
        }).catch(() => () => {})
      : Promise.resolve(() => {});
    return () => {
      live.current = false;
      serial.current++;
      void stop.then((unlisten) => unlisten());
    };
  }, [available, refresh]);
  useSaveNews(profile.id, (changed) => {
    if (!changed || changed === gameId) void refresh();
  });

  const task = async (kind: SaveTask, run: (id: string) => Promise<unknown>) => {
    if (operation.current) return false;
    const id = crypto.randomUUID();
    operation.current = id;
    setBusy(kind);
    setError("");
    setDone(null);
    setWork(null);
    try {
      await run(id);
      return true;
    } catch (error) {
      if (live.current) setError(saveProblemKey(error));
      return false;
    } finally {
      operation.current = "";
      if (live.current) {
        setBusy(null);
        setWork(null);
      }
    }
  };
  const looksAt = async (id: string, picked: SaveFolderChoice[], operationId: string) => {
    const goal = wanted.current;
    const value = await saveEngine.plan(
      profile,
      goal,
      id,
      picked,
      operationId,
      oldVault(profile.id, goal),
    );
    if (!live.current) return;
    setChoices(picked);
    setPlan(value);
  };
  const status: SaveGameStatus | null =
    overview?.games.find((game) => (gameId ? game.gameId === gameId : game.key === key)) ?? null;
  return {
    available,
    overview,
    status: owner ? null : status,
    backups,
    away,
    damaged,
    loading,
    busy,
    work,
    plan,
    receipt,
    error,
    done,
    refresh,
    backup: (label: string) =>
      task("backup", async (id) => {
        setReceipt(null);
        const made = await saveEngine.backup(profile, gameId!, label.trim(), id);
        if (live.current)
          setDone({ key: made ? "games.saves.state.safe" : "games.saves.nothingNew" });
        await refresh();
      }),
    review: (backupId: string) =>
      task("plan", async (id) => {
        setReceipt(null);
        await looksAt(backupId, [], id);
      }),
    /** Says where files go that this computer has no place for yet. */
    place: (index: number, path: string) =>
      task("plan", (id) =>
        plan
          ? looksAt(
              plan.backup.id,
              [...choices.filter((one) => one.index !== index), { index, path }],
              id,
            )
          : Promise.resolve(),
      ),
    leavePlan: () => {
      if (operation.current) return;
      setPlan(null);
      setChoices([]);
      setError("");
    },
    restore: () =>
      task("restore", async (id) => {
        if (!plan?.token) return;
        try {
          const value = await saveEngine.restore(profile, plan.token, id);
          if (live.current) {
            setReceipt(value);
            setPlan(null);
            setChoices([]);
          }
        } catch (error) {
          // The plan may be used up. A new look is needed before another try.
          if (live.current) {
            setPlan(null);
            setChoices([]);
          }
          throw error;
        } finally {
          await refresh();
        }
      }),
    closeReceipt: () => setReceipt(null),
    chooseFolders: (paths: string[]) =>
      task("folders", async () => {
        await saveEngine.chooseFolders(profile, gameId!, paths);
        await refresh();
      }),
    dismiss: () =>
      task("folders", async () => {
        await saveEngine.dismiss(profile, gameId!);
        await refresh();
      }),
    setAutomatic: (on: boolean) =>
      task("game", async () => {
        await saveEngine.setGame(profile, gameId!, on);
        await refresh();
      }),
    keepMine: () =>
      task("keep", async (id) => {
        await saveEngine.keepMine(profile, gameId!, id);
        await refresh();
      }),
    exportTo: (backupId: string, folder: string) =>
      task("export", async (id) => {
        const goal = wanted.current;
        const path = await saveEngine.export(
          profile,
          goal,
          backupId,
          folder,
          id,
          oldVault(profile.id, goal),
        );
        if (live.current) setDone({ key: "games.saves.exported", vars: { path } });
      }),
    remove: (backupId: string) =>
      task("delete", async () => {
        await saveEngine.remove(profile, wanted.current, backupId);
        await refresh();
      }),
    cancel: () => {
      if (operation.current) void saveEngine.cancel(operation.current).catch(() => {});
    },
  };
}
export type GameSaveBackups = ReturnType<typeof useGameSaveBackups>;
