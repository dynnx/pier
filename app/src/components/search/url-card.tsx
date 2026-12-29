import { Link2 } from "lucide-react";
import { Play } from "@/components/icons/play-filled";
import { useMemo, useRef, useState } from "react";
import {
  agreeToDirect,
  directAgreedInSettings,
  needsDirectYes,
  neverWithoutDebrid,
  torrentsStopped,
  videoKey,
} from "@/lib/torrent/direct-gate";
import { directUrlNotWebReady } from "@/lib/torrent/magnet";
import { torrentHashInUrl } from "@/lib/torrent/stremio-stream";
import { useView, type PlayerSrc } from "@/lib/view";
import { useT } from "@/lib/i18n";
import { playError, translatePickerError } from "@/views/play-picker/picker-utils";
import { TorrentQuestion } from "./torrent-question";

export function UrlCard({ raw, onClose }: { raw: string; onClose: () => void }) {
  const t = useT();
  const { openPlayer } = useView();
  const url = raw.trim();
  const fallbackTitle = t("Direct stream");
  const title = useMemo(() => fileTitle(url, fallbackTitle), [url, fallbackTitle]);

  const meta: PlayerSrc["meta"] = { id: `url:${url}`, type: "movie", name: title };
  const cardRef = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  /** A link to a streaming server joins a torrent, so it goes by the same rules as a magnet. */
  const onPlay = (agreed = false) => {
    const hash = torrentHashInUrl(url);
    if (hash && (torrentsStopped() || neverWithoutDebrid())) {
      setRefused(
        torrentsStopped()
          ? translatePickerError(t, playError("direct-torrent-disabled"))
          : t(
              "Torrents only play through your debrid service, so nobody sharing the file sees your IP address.",
            ),
      );
      return;
    }
    if (hash && !agreed && (needsDirectYes() || !directAgreedInSettings())) {
      setAsking(true);
      return;
    }
    if (hash) agreeToDirect(videoKey(meta), hash);
    const src: PlayerSrc = {
      meta,
      url,
      title,
      notWebReady: directUrlNotWebReady(url),
    };
    onClose();
    openPlayer(src);
  };

  return (
    <div
      ref={cardRef}
      className="flex items-center gap-4 rounded-2xl border border-accent/40 bg-accent/10 px-5 py-4"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent/20 text-accent">
        <Link2 size={22} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
          {t("Direct link")}
        </span>
        <span className="truncate text-[15px] font-semibold text-ink">{title}</span>
        {refused ? (
          <span className="text-[12px] text-ink-subtle">{refused}</span>
        ) : (
          <span className="truncate text-[12.5px] text-ink-subtle">{url}</span>
        )}
      </div>
      <button
        type="button"
        onClick={() => onPlay()}
        className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-ink px-6 text-[15px] font-semibold text-canvas transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98]"
      >
        <Play size={18} fill="currentColor" />
        {t("Play")}
      </button>
      {asking && (
        <TorrentQuestion
          meta={meta}
          title={title}
          card={cardRef.current}
          onYes={() => {
            setAsking(false);
            onPlay(true);
          }}
          onNo={() => setAsking(false)}
        />
      )}
    </div>
  );
}

function fileTitle(url: string, fallback: string): string {
  try {
    const path = new URL(url).pathname;
    const base = path.split("/").filter(Boolean).pop();
    if (!base) return fallback;
    return decodeURIComponent(base);
  } catch {
    return fallback;
  }
}
