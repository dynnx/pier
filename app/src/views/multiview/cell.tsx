import {
  AlertTriangle,
  Loader2,
  Maximize,
  Minimize,
  Plus,
  RefreshCw,
  Repeat2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SlotChannel } from "@/lib/multiview/store";
import { createTileBridge } from "@/lib/multiview/tile-bridge";
import { getPlaybackStatus, setPlaybackClock } from "@/lib/player/playback-clock";
import { useT } from "@/lib/i18n";
import { MultiPlayer } from "./multi-player";
import { TileControls, useTileSnapshot, type TileSound } from "./tile-controls";
import { TileSubling } from "./tile-subling";
import { useTileRest } from "./use-tile-rest";

export type SlotStatus = "loading" | "playing" | "retrying" | "offline";

const MAX_AUTO_RETRIES = 2;
const BACKOFF_MS = [2500, 6000];
/** The top bar over a tile that fills the screen. */
const FULL_BAR_PX = 56;
const CONTROLS_PX = 44;
const SEEK_PX = 32;

/** What the tile with the controls has besides the others. */
export type TileExtras = {
  /** It was clicked. Subling can also be on without the controls. */
  controls: boolean;
  sound: TileSound;
  subling: boolean;
  onSubling?: () => void;
  /** Tiles beside it that use the same provider. */
  otherStreams: number;
  /** The channel window is open. */
  locked: boolean;
  /** Another video is open and has the clock of the player's parts. */
  busy: boolean;
};

export function Cell({
  channel,
  focused,
  maxHeight,
  onPick,
  onClose,
  onFocus,
  onMute,
  onFull,
  full,
  covered,
  away,
  volume,
  extras,
}: {
  slot: number;
  channel: SlotChannel | null;
  focused: boolean;
  status?: SlotStatus;
  maxHeight?: number;
  onPick: () => void;
  onClose: () => void;
  onFocus: (first: boolean) => void;
  onMute: () => void;
  onFull: (doubleClick: boolean) => void;
  full: boolean;
  /** Another tile fills the screen over this one. */
  covered: boolean;
  /** Nobody touched anything for a while. */
  away: boolean;
  volume: number;
  /** Only the chosen tile has them. */
  extras: TileExtras | null;
}) {
  const t = useT();
  const [status, setStatus] = useState<SlotStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const retryTimer = useRef<number | null>(null);
  const attemptsUsed = useRef(0);
  const tileRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);

  const { url, userAgent } = channel ?? {};
  const reconnect = useRef(() => {});
  const bridge = useMemo(
    () => (url ? createTileBridge({ url, userAgent }, () => reconnect.current()) : null),
    [url, userAgent],
  );
  const chosen = extras !== null;
  const snap = useTileSnapshot(chosen ? bridge : null);
  const withControls = !!extras?.controls && status === "playing";
  // Over a standing picture, or with a list open, they stay.
  const hold = withControls && (menuOpen || snap.status === "paused");
  const rest = useTileRest(tileRef, withControls, hold);

  useEffect(() => {
    const area = areaRef.current;
    if (!chosen || !area || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setWidth(area.clientWidth));
    setWidth(area.clientWidth);
    watch.observe(area);
    return () => watch.disconnect();
  }, [chosen, url]);

  // The seek bar and Subling read one clock. A film in a corner of the window keeps its own.
  const clock = chosen && !extras.busy;
  useEffect(() => {
    if (!clock || !bridge) return;
    const stop = bridge.subscribe((next) => {
      if (getPlaybackStatus() === "idle") setPlaybackClock(next.positionSec, next.bufferedSec);
    });
    return () => {
      stop();
      if (getPlaybackStatus() === "idle") setPlaybackClock(0, 0);
    };
  }, [clock, bridge]);

  useEffect(() => {
    attemptsUsed.current = 0;
    setAttempt(0);
    setStatus("loading");
    if (retryTimer.current != null) {
      window.clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }, [channel?.url]);

  useEffect(() => {
    return () => {
      if (retryTimer.current != null) window.clearTimeout(retryTimer.current);
    };
  }, []);

  if (!channel) {
    return (
      <button
        onClick={onPick}
        inert={covered}
        className="group flex h-full w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-edge-soft bg-elevated/20 transition-colors hover:border-edge hover:bg-elevated/40"
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-elevated text-ink-muted transition-colors group-hover:text-ink">
          <Plus size={22} strokeWidth={2.2} />
        </span>
        <span className="text-[13px] font-medium text-ink-muted">{t("Add a channel")}</span>
      </button>
    );
  }

  const playerKey = `${channel.url}-${attempt}`;
  const exhausted = status === "offline" && attemptsUsed.current >= MAX_AUTO_RETRIES;

  const onPlayerError = () => {
    if (retryTimer.current != null || bridge?.broke()) return;
    if (attemptsUsed.current >= MAX_AUTO_RETRIES) {
      setStatus("offline");
      return;
    }
    const delay = BACKOFF_MS[Math.min(attemptsUsed.current, BACKOFF_MS.length - 1)];
    setStatus("retrying");
    retryTimer.current = window.setTimeout(() => {
      retryTimer.current = null;
      attemptsUsed.current += 1;
      setAttempt((n) => n + 1);
      setStatus("loading");
    }, delay);
  };

  const onPlayerPlaying = () => {
    if (retryTimer.current != null) {
      window.clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
    attemptsUsed.current = 0;
    setStatus("playing");
  };

  const manualRetry = () => {
    if (retryTimer.current != null) {
      window.clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
    attemptsUsed.current = 0;
    setStatus("loading");
    setAttempt((n) => n + 1);
  };

  reconnect.current = manualRetry;

  // Without a picture the buttons stay: they are the way back and to another channel.
  const barAway = away && !hold && (!full || status === "playing");
  const shown = withControls && !rest;
  const reach = bridge?.reach();
  const barPx = CONTROLS_PX + (reach && reach.end - reach.start >= 45 ? SEEK_PX : 0);

  return (
    <div
      ref={tileRef}
      data-multiview-tile=""
      data-full={full ? "" : undefined}
      inert={covered}
      onClick={(e) => onFocus(e.detail <= 1)}
      className={`flex flex-col overflow-hidden ${
        full
          ? `fixed inset-0 z-[200] ${barAway ? "cursor-none" : ""}`
          : `h-full w-full rounded-2xl ring-1 transition-[box-shadow] ${
              focused ? "ring-2 ring-accent" : "ring-edge-soft hover:ring-edge"
            }`
      }`}
      style={{ background: "#1b1d23" }}
    >
      <div
        data-tile-bar=""
        data-away={barAway ? "" : undefined}
        className={`flex shrink-0 items-center gap-2 transition-opacity duration-200 ${
          full
            ? `absolute inset-x-0 top-0 z-10 h-14 bg-gradient-to-b from-black/75 to-transparent px-5 ${
                barAway ? "pointer-events-none opacity-0" : ""
              }`
            : "h-9 border-b border-edge-soft/60 px-3"
        }`}
      >
        <span className="truncate text-[12px] font-medium text-white">{channel.name}</span>
        <div
          className={`ms-auto flex items-center gap-1 transition-opacity duration-200 ${
            barAway && !full ? "pointer-events-none opacity-0" : ""
          }`}
        >
          <button
            onClick={(e) => {
              e.stopPropagation();
              onPick();
            }}
            aria-label={t("Change channel")}
            title={t("Change channel")}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/65 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Repeat2 size={13} />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (focused) onMute();
              else onFocus(true);
            }}
            aria-label={focused ? t("Mute") : t("Unmute this cell")}
            title={focused ? t("Mute") : t("Unmute this cell")}
            className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
              focused ? "bg-accent text-black" : "text-white/65 hover:bg-white/15 hover:text-white"
            }`}
          >
            {focused ? <Volume2 size={13} /> : <VolumeX size={13} />}
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onFull(false);
            }}
            aria-label={full ? t("Exit fullscreen") : t("Enter fullscreen")}
            title={full ? t("Exit fullscreen") : t("Enter fullscreen")}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/65 transition-colors hover:bg-white/15 hover:text-white"
          >
            {full ? <Minimize size={13} /> : <Maximize size={13} />}
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label={t("Close cell")}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/65 transition-colors hover:bg-danger/20 hover:text-danger"
          >
            <X size={13} />
          </button>
        </div>
      </div>
      <div
        ref={areaRef}
        data-tip-bounds=""
        className={`relative min-h-0 flex-1 ${withControls && rest ? "cursor-none" : ""}`}
        onDoubleClick={(e) => {
          if (!(e.target as Element).closest("button")) onFull(true);
        }}
      >
        {!exhausted && (
          <MultiPlayer
            key={playerKey}
            url={channel.url}
            userAgent={channel.userAgent}
            muted={!focused}
            volume={volume}
            maxHeight={maxHeight}
            onPlaying={onPlayerPlaying}
            onError={onPlayerError}
            onMedia={bridge?.media}
          />
        )}
        {bridge && extras?.subling && status !== "offline" && (
          <TileSubling
            key={channel.url}
            bridge={bridge}
            channel={channel}
            showChrome={shown}
            tile={{
              topBarPx: full ? FULL_BAR_PX : 0,
              bottomBarPx: shown ? barPx : 0,
              otherStreams: extras.otherStreams,
              locked: extras.locked,
            }}
            reload={manualRetry}
          />
        )}
        {bridge && extras && withControls && (
          <TileControls
            bridge={bridge}
            snap={snap}
            width={width}
            full={full}
            shown={shown}
            locked={extras.locked}
            clock={!extras.busy}
            sound={extras.sound}
            subling={extras.subling}
            onSubling={extras.onSubling}
            onFull={() => onFull(false)}
            onMenu={setMenuOpen}
          />
        )}
        {status !== "playing" && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/30 text-white/65">
            {status === "offline" ? (
              <>
                <AlertTriangle size={22} className="text-danger" />
                <span className="text-[12px] font-medium text-white/80">{t("Stream offline")}</span>
                {exhausted && (
                  <p className="max-w-[260px] text-center text-[11px] leading-snug text-white/65">
                    {t(
                      "If multiple streams are running, your IPTV provider may limit concurrent connections.",
                    )}
                  </p>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    manualRetry();
                  }}
                  className="pointer-events-auto mt-1 flex h-7 items-center gap-1.5 rounded-full border border-white/25 px-3 text-[11.5px] font-medium text-white/80 transition-colors hover:border-white/50 hover:text-white"
                >
                  <RefreshCw size={11} strokeWidth={2.4} />
                  {t("Retry")}
                </button>
              </>
            ) : (
              <>
                <Loader2 size={20} className="animate-spin" />
                {status === "retrying" && (
                  <span className="text-[11px] font-medium text-white/80">
                    {t("Reconnecting…")}
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
