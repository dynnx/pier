import {
  DOWNLOAD_PROGRESS_UI_INTERVAL,
  isImportantDownloadEvent,
} from "@/lib/games/download-event-batching";
import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { StartTorrent } from "@/lib/generated/games-requests-ipc";
import { childIsOpen } from "@/lib/child-open";
import { osClass } from "@/lib/platform";
import type { PreparationDraft } from "@/lib/games/download-preparation";
import {
  torrentError,
  type GameTorrent,
  type TorrentRequest,
  type TorrentSeedPolicy,
} from "@/lib/games/torrents";
import { gameTorrentBlocked, hashMagnet, joinGameTorrent } from "@/lib/games/torrent-gate";
import { downloadGame, type DownloadGame } from "@/lib/games/transfers";
import {
  forgetDownloadContext,
  mergeDownloadContext,
  refreshDownloadContexts,
  rememberDownloadContext,
} from "@/lib/games/download-context";

export function useGameTorrents(profile: string, active: boolean) {
  const available = isTauri() && ["windows", "linux", "macos"].includes(osClass());
  const [state, setState] = useState<{ profile: string; records: GameTorrent[] }>({
    profile,
    records: [],
  });
  const [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState<string[]>([]),
    [draft, setDraft] = useState<string | null>(null);
  const [draftGame, setDraftGame] = useState<DownloadGame | undefined>();
  const [draftReview, setDraftReview] = useState(false);
  const drafting = useRef(false);
  const owner = useRef(profile),
    live = useRef(true),
    revision = useRef(0),
    pending = useRef(new Set<string>()),
    events = useRef(new Map<string, GameTorrent>());
  owner.current = profile;
  const valid = () => live.current && owner.current === profile;
  const staged = useRef(new Map<string, GameTorrent>());
  const progressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelProgressTimer = () => {
    if (progressTimer.current !== null) clearTimeout(progressTimer.current);
    progressTimer.current = null;
    staged.current.clear();
  };
  const flushProgress = () => {
    if (progressTimer.current !== null) clearTimeout(progressTimer.current);
    progressTimer.current = null;
    const batch = [...staged.current.values()];
    staged.current.clear();
    if (!batch.length || !valid()) return;
    setState((previous) => {
      const merged = new Map(
        (previous.profile === profile ? previous.records : []).map((record) => [record.id, record]),
      );
      for (const value of batch) merged.set(value.id, mergeDownloadContext("torrent", value));
      return { profile, records: [...merged.values()] };
    });
  };

  const refresh = async () => {
    if (!available) return;
    refreshDownloadContexts();
    const request = ++revision.current;
    setLoading(true);
    setError("");
    events.current.clear();
    try {
      const records = await invoke<GameTorrent[]>("games_list_torrents", { profile });
      if (valid() && request === revision.current)
        setState({
          profile,
          records: [
            ...new Map(
              [...records, ...events.current.values()]
                .filter((item) => item.profile === profile)
                .map((item) => [item.id, mergeDownloadContext("torrent", item)]),
            ).values(),
          ],
        });
    } catch (reason) {
      if (valid() && request === revision.current) setError(torrentError(reason));
    } finally {
      if (valid() && request === revision.current) setLoading(false);
    }
  };
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      cancelProgressTimer();
    };
  }, []);
  useEffect(() => {
    cancelProgressTimer();
    pending.current.clear();
    events.current.clear();
    setBusy([]);
    setError("");
    drafting.current = false;
    setDraft(null);
    setDraftGame(undefined);
    setDraftReview(false);
  }, [profile]);
  useEffect(() => {
    if (!available) return;
    let current = true;
    const stop = listen<GameTorrent>("games:torrent", ({ payload }) => {
      if (!current || !valid() || payload.profile !== profile) return;
      const previous = events.current.get(payload.id);
      events.current.set(payload.id, payload);
      staged.current.set(payload.id, payload);
      if (isImportantDownloadEvent(previous, payload)) flushProgress();
      else if (progressTimer.current === null)
        progressTimer.current = setTimeout(flushProgress, DOWNLOAD_PROGRESS_UI_INTERVAL);
    }).catch(() => () => {});
    const stopQueue = listen<string>("games:download-queue", ({ payload }) => {
      if (current && valid() && payload === profile) void refresh();
    }).catch(() => () => {});
    return () => {
      current = false;
      void stop.then((unlisten) => unlisten());
      void stopQueue.then((unlisten) => unlisten());
    };
  }, [available, profile]);
  useEffect(() => {
    if (active) void refresh();
  }, [active, available, profile]);
  /** Null when somebody was asked about going without debrid and didn't say yes. */
  const start = async (
    request: TorrentRequest,
    preparation: PreparationDraft | null | undefined,
    infoHash: string,
  ) => {
    if (!(await joinGameTorrent(infoHash, "Use torrent", true))) return null;
    const record = await invoke<GameTorrent>("games_start_torrent", {
      args: { ...request, game: downloadGame(request.game), profile } satisfies StartTorrent,
      preparation: preparation ?? null,
    });
    if (record.profile === profile)
      rememberDownloadContext(profile, "torrent", record.id, request.game);
    const enriched = mergeDownloadContext("torrent", record);
    if (valid() && record.profile === profile)
      setState((previous) => ({
        profile,
        records: [
          ...(previous.profile === profile ? previous.records : []).filter(
            (item) => item.id !== record.id,
          ),
          mergeDownloadContext("torrent", events.current.get(record.id) ?? record),
        ],
      }));
    return enriched;
  };
  const joins = async (id: string, confirmLabel: string) => {
    const record = events.current.get(id) ?? state.records.find((item) => item.id === id);
    if (!record) throw new Error("torrent_missing");
    // One that can't go on by itself can still come through debrid. Of a group, the first is offered.
    if (
      !drafting.current &&
      record.status !== "complete" &&
      !childIsOpen() &&
      gameTorrentBlocked()
    )
      begin(hashMagnet(record.infoHash), record.game);
    return (await joinGameTorrent(record.infoHash, confirmLabel, true)) && valid();
  };
  const action = async (
    id: string,
    action: "pause" | "resume" | "remove" | "earlier" | "later",
  ) => {
    if (pending.current.has(id)) return;
    pending.current.add(id);
    setBusy([...pending.current]);
    setError("");
    try {
      if (action === "resume" && !(await joins(id, "Resume"))) return false;
      await invoke("games_torrent_action", { profile, id, action });
      if (action === "remove") forgetDownloadContext(profile, "torrent", id);
      if (valid()) {
        if (action === "remove") {
          events.current.delete(id);
          setState((previous) => ({
            ...previous,
            records: previous.records.filter((item) => item.id !== id),
          }));
        } else await refresh();
      }
      return valid();
    } catch (reason) {
      if (valid()) setError(torrentError(reason));
      return false;
    } finally {
      if (valid()) {
        pending.current.delete(id);
        setBusy([...pending.current]);
      }
    }
  };
  const seed = async (id: string, policy: TorrentSeedPolicy) => {
    if (pending.current.has(id)) return false;
    pending.current.add(id);
    setBusy([...pending.current]);
    setError("");
    try {
      if (!(await joins(id, "Use torrent"))) return false;
      await invoke("games_seed_torrent", { profile, id, policy });
      if (valid()) await refresh();
      return valid();
    } catch (reason) {
      if (valid()) setError(torrentError(reason));
      return false;
    } finally {
      if (valid()) {
        pending.current.delete(id);
        setBusy([...pending.current]);
      }
    }
  };
  const reveal = async (record: GameTorrent) => {
    try {
      const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
      await revealItemInDir(record.destination);
    } catch (reason) {
      if (valid()) setError(torrentError(reason));
    }
  };
  const begin = (source = "", game?: DownloadGame, review = false) => {
    if (available) {
      drafting.current = true;
      setDraft(source);
      setDraftGame(downloadGame(game));
      setDraftReview(review);
    }
  };
  return {
    profile,
    available,
    records: state.profile === profile ? state.records : [],
    loading,
    error,
    busy,
    draft,
    draftGame,
    draftReview,
    begin,
    close: () => {
      drafting.current = false;
      setDraft(null);
      setDraftGame(undefined);
      setDraftReview(false);
    },
    refresh,
    start,
    action,
    seed,
    reveal,
    dismissError: () => setError(""),
  };
}
export type GameTorrents = ReturnType<typeof useGameTorrents>;
