import { AlertCircle, FileVideo, Loader2, Magnet } from "lucide-react";
import { Play } from "@/components/icons/play-filled";
import { useEffect, useMemo, useRef, useState } from "react";
import { parse } from "parse-torrent-title";
import { awaitCastServerReady, remoteStreamServerUrl } from "@/lib/stremio-server";
import { useDebridClients } from "@/lib/debrid/registry";
import { offerAfterFailure } from "@/lib/debrid/stop-flow";
import { proxyLink } from "@/lib/stream-proxy";
import { resolveViaDebrids } from "@/lib/streams/resolve";
import {
  DEBRID_ONLY,
  directAgreedInSettings,
  needsDirectYes,
  videoKey,
} from "@/lib/torrent/direct-gate";
import { parseMagnet, serializeMagnet } from "@/lib/torrent/magnet";
import {
  buildTorrentStreamUrl,
  createAndListFiles,
  directTorrentEnabled,
  isVideoFile,
  type TorrentFile,
} from "@/lib/torrent/stremio-stream";
import {
  lastEngineAddError,
  scheduleAbandonedTorrentRemoval,
  torrentEngineAdd,
  torrentEngineSelect,
  torrentEngineStatus,
  type AddResult,
} from "@/lib/torrent/local-engine";
import type { Meta } from "@/lib/cinemeta";
import { TorrentQuestion } from "./torrent-question";
import { useView, type PlayerSrc } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { serverCan } from "@/lib/server/info";
import { playError, translatePickerError } from "@/views/play-picker/picker-utils";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type Mode = "idle" | "starting" | "picking" | "error";
type Translate = (key: string, vars?: Record<string, string | number>) => string;

export function MagnetCard({ raw, onClose }: { raw: string; onClose: () => void }) {
  const { openPlayer } = useView();
  const t = useT();
  const parsed = useMemo(() => parseMagnet(raw), [raw]);
  const [mode, setMode] = useState<Mode>("idle");
  const [asking, setAsking] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const [files, setFiles] = useState<TorrentFile[]>([]);
  const [engine, setEngine] = useState<AddResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pendingEngineRef = useRef<string | null>(null);
  const debrids = useDebridClients();
  const debridAcRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      debridAcRef.current?.abort();
      const infoHash = pendingEngineRef.current;
      if (infoHash) scheduleAbandonedTorrentRemoval(infoHash, 0);
    },
    [],
  );

  const dn = parsed?.name ?? null;
  const label = useMemo(() => cleanReleaseName(dn, t), [dn, t]);

  if (!parsed) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-edge-soft bg-elevated/60 px-5 py-4">
        <AlertCircle size={22} className="shrink-0 text-ink-subtle" />
        <span className="text-[14px] text-ink-muted">
          {t("That does not look like a valid magnet link or infohash.")}
        </span>
      </div>
    );
  }

  // Named by the link alone. Looking the title up would send the link's words to a search service.
  const film: Meta = { id: `magnet:${parsed.infoHash}`, type: "movie", name: label };

  const startPlay = async (
    fileIdx: number | null,
    name?: string,
    engineOverride?: AddResult,
    debridUrl?: string,
  ) => {
    let url: string;
    const activeEngine = engineOverride ?? engine;
    if (debridUrl) {
      url = debridUrl;
    } else if (activeEngine) {
      const idx = fileIdx ?? 0;
      await torrentEngineSelect(activeEngine.info_hash, idx);
      url = `${activeEngine.stream_base}/${activeEngine.info_hash.toLowerCase()}/${idx}`;
    } else {
      url = buildTorrentStreamUrl({
        infoHash: parsed.infoHash,
        fileIdx,
        trackers: parsed.trackers,
        filename: name ?? null,
      });
    }
    const src: PlayerSrc = {
      meta: film,
      url,
      title: name ?? label,
      streamRef: {
        resolvedFilename: name ?? null,
        infoHash: parsed.infoHash,
        fileIdx: fileIdx ?? null,
      },
    };
    pendingEngineRef.current = null;
    onClose();
    openPlayer(src);
  };

  /** With debrid linked a magnet goes there first, like any other torrent. True: carry on direct. */
  const askDebridFirst = async (): Promise<boolean> => {
    const ac = new AbortController();
    debridAcRef.current?.abort();
    debridAcRef.current = ac;
    const r =
      debrids.length > 0
        ? await resolveViaDebrids(parsed.infoHash, undefined, {}, debrids, ac.signal, true)
        : ({ ok: false, code: DEBRID_ONLY } as const);
    if (ac.signal.aborted) return false;
    if (r.ok) {
      let url = r.data.url;
      if (r.data.headers && Object.keys(r.data.headers).length > 0)
        url = (await proxyLink(r.data).catch(() => null))?.url ?? url;
      await startPlay(r.data.fileIdx ?? null, r.data.filename, undefined, url);
      return false;
    }
    const next = await offerAfterFailure({
      failure: r,
      stream: { infoHash: parsed.infoHash },
      debrids,
      video: videoKey(film),
      signal: ac.signal,
      canPick: false,
    });
    if (next === "again") return askDebridFirst();
    if (next === "direct") return true;
    if (!ac.signal.aborted) setMode("idle");
    return false;
  };

  const onPlay = async (agreed = false) => {
    setMode("starting");
    setError(null);
    if (needsDirectYes()) {
      if (!(await askDebridFirst())) return;
    } else if (!directTorrentEnabled()) {
      setMode("error");
      setError(translatePickerError(t, playError("direct-torrent-disabled")));
      return;
    } else if (!agreed && !directAgreedInSettings()) {
      setMode("idle");
      setAsking(true);
      return;
    }

    if (remoteStreamServerUrl()) {
      const ready = await awaitCastServerReady(8000);
      if (!ready) {
        setMode("error");
        setError(
          t("Your remote streaming server is not reachable. Check its address in Settings."),
        );
        return;
      }
      const created = await createAndListFiles(parsed.infoHash, parsed.trackers);
      const videos = (created?.files ?? []).filter(isVideoFile).sort((a, b) => b.length - a.length);
      if (videos.length === 0) {
        setMode("error");
        setError(t("No playable video file was found in this torrent."));
        return;
      }
      if (videos.length > 1) {
        setFiles(videos);
        setMode("picking");
        return;
      }
      void startPlay(videos[0]?.idx ?? null, videos[0]?.name);
      return;
    }

    if (!isTauri && !serverCan("torrents")) {
      setMode("error");
      setError(t("Direct torrent play needs the Pier desktop app."));
      return;
    }

    let status = await torrentEngineStatus();
    if (!status?.ready) {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && !status?.ready) {
        await new Promise((r) => window.setTimeout(r, 300));
        status = await torrentEngineStatus();
      }
    }
    if (!status?.ready) {
      setMode("error");
      setError(
        t("The streaming engine is still starting up. Give it a moment and press Play again."),
      );
      return;
    }

    setEngine(null);
    // Written out again with the hex hash, which the debrid check reads (a pasted one may be base32).
    const added = await torrentEngineAdd(
      serializeMagnet(parsed),
      parsed.trackers,
      undefined,
      "magnet-card",
    );
    if (!added || added.files.length === 0) {
      setMode("error");
      const e = lastEngineAddError();
      setError(
        e && /peer|timed out|timeout/i.test(e)
          ? t(
              "Could not find any peers for this torrent yet. It may be dead or very low on seeders.",
            )
          : t("Could not start this torrent."),
      );
      return;
    }
    if (added.already_managed !== true) pendingEngineRef.current = added.info_hash;
    setEngine(added);
    const videos = added.files.filter(isVideoFile).sort((a, b) => b.length - a.length);
    if (videos.length === 0) {
      if (pendingEngineRef.current) {
        scheduleAbandonedTorrentRemoval(pendingEngineRef.current, 0);
        pendingEngineRef.current = null;
      }
      setMode("error");
      setError(t("No playable video file was found in this torrent."));
      return;
    }
    if (videos.length > 1) {
      setFiles(videos);
      setMode("picking");
      return;
    }
    void startPlay(videos[0].idx, videos[0].name, added);
  };

  const playButton = (
    <button
      type="button"
      onClick={() => void onPlay()}
      disabled={mode === "starting"}
      className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-ink px-6 text-[15px] font-semibold text-canvas transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98] disabled:opacity-60"
    >
      {mode === "starting" ? (
        <Loader2 size={18} className="animate-spin" />
      ) : (
        <Play size={18} fill="currentColor" />
      )}
      {mode === "starting" ? t("Starting") : t("Play")}
    </button>
  );

  const question = asking && (
    <TorrentQuestion
      meta={film}
      title={dn ?? label}
      card={cardRef.current}
      onYes={() => {
        setAsking(false);
        void onPlay(true);
      }}
      onNo={() => setAsking(false)}
    />
  );

  if (mode === "picking") {
    return (
      <div className="flex flex-col gap-1.5 rounded-2xl border border-edge-soft bg-elevated/60 p-3">
        <div className="flex items-center gap-2 px-2 pb-1.5 pt-1">
          <FileVideo size={18} className="text-accent" />
          <span className="text-[12.5px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
            {t("{count} playable files", { count: files.length })}
          </span>
        </div>
        {files.map((f) => (
          <button
            key={f.idx}
            type="button"
            onClick={() => startPlay(f.idx, f.name)}
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-start transition-colors hover:bg-canvas/60"
          >
            <Play size={18} className="shrink-0 text-ink-muted" />
            <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{f.name}</span>
            <span className="shrink-0 text-[12px] tabular-nums text-ink-subtle">
              {formatSize(f.length)}
            </span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      className="flex items-center gap-4 rounded-2xl border border-accent/40 bg-accent/10 px-5 py-4"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent/20 text-accent">
        <Magnet size={22} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
          {t("Torrent link")}
        </span>
        <span className="truncate text-[15px] font-semibold text-ink">{label}</span>
        <span className="truncate text-[12.5px] text-ink-subtle">
          {error ?? t("Streams directly from peers over your own connection.")}
        </span>
      </div>
      {playButton}
      {question}
    </div>
  );
}

function cleanReleaseName(dn: string | null, t: Translate): string {
  if (!dn) return t("Magnet stream");
  const info = parse(dn);
  const title = (info.title ?? "").trim();
  if (title) {
    let line = title;
    if (info.season != null && info.episode != null) {
      line += ` · ${t("S{season} · E{episode}", {
        season: info.season,
        episode: info.episode,
      })}`;
    } else if (info.year) line += ` · ${info.year}`;
    if (info.resolution) line += ` · ${info.resolution}`;
    return line;
  }
  const stripped = dn
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[._]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return t("Magnet stream");
  return stripped.length > 70 ? `${stripped.slice(0, 67).trimEnd()}…` : stripped;
}

function formatSize(bytes: number): string {
  if (!bytes) return "";
  const gb = bytes / 1e9;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}
