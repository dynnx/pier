import {
  ChevronDown,
  ChevronUp,
  Grid2x2,
  History,
  Info,
  Maximize,
  Minimize,
  Rows2,
  Square,
  StopCircle,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  lastMultiviewChannels,
  layoutSlotCount,
  maxTiles,
  QUALITY_HEIGHT,
  readMultiviewQuality,
  saveMultiviewQuality,
  useMultiviewStore,
  type Layout,
  type MultiviewQuality,
} from "@/lib/multiview/store";
import type { EpgIndex, IptvChannel, IptvPlaylist, IptvPlaylistSource } from "@/lib/iptv/types";
import { useT } from "@/lib/i18n";
import { WindowControls } from "@/chrome/window-controls";
import { exitWindowFullscreen, toggleWindowFullscreen } from "@/lib/fullscreen-state";
import { useWindowFullscreen } from "@/lib/use-window-fullscreen";
import { borrowWindowFullscreen, followSystemFullscreen } from "@/lib/window-fullscreen-loan";
import { useAway } from "@/lib/use-away";
import { emitListToast } from "@/components/lists/list-toast";
import { findHotkeyMatch, shouldHandleGlobalKeyboardEvent } from "@/lib/hotkeys";
import { loadStoredSettings } from "@/lib/settings/load";
import { useBackSteps } from "@/lib/multiview/use-back-steps";
import { readMultiviewVolume, saveMultiviewVolume } from "@/lib/multiview/volume";
import { isMacDesktop, isWindowsDesktop } from "@/lib/platform";
import { usePlaybackStatus } from "@/lib/player/playback-clock";
import { Grid } from "./multiview/grid";
import { ChannelPicker } from "./multiview/channel-picker";
import { pushActivityHint } from "@/lib/discord/activity-hint";

/** Softer than this can't be told from silence when the sound comes back on. */
const HEARD = 0.1;

/** Channels of one account share its connections. */
const accountOf = (url: string) =>
  /^https?:\/\/[^/]+\/(?:live\/)?[^/]+\/[^/]+(?=\/\d+)/i.exec(url)?.[0].replace("/live/", "/") ??
  /^\w+:\/\/[^/]+/.exec(url)?.[0];

const LAYOUTS: { id: Layout }[] = [
  { id: "1" },
  { id: "2" },
  { id: "2v" },
  { id: "3" },
  { id: "2x2" },
  { id: "2x3" },
  { id: "3x3" },
];

export function MultiviewView({
  channels,
  epg,
  active,
  sources,
  playlists,
  loading,
}: {
  channels: IptvChannel[];
  epg: EpgIndex | null;
  active: boolean;
  sources: IptvPlaylistSource[];
  playlists: Map<string, IptvPlaylist>;
  loading: boolean;
}) {
  const t = useT();
  const store = useMultiviewStore();
  const [pickerSlot, setPickerSlot] = useState<number | null>(null);
  const [quality, setQuality] = useState(readMultiviewQuality);
  const [collapsed, setCollapsed] = useState(false);
  const windowFullscreen = useWindowFullscreen();
  /** The tile that fills the screen, and the sound to go back to. */
  const [full, setFull] = useState<{ slot: number; sound: number; subling: boolean } | null>(
    null,
  );
  const hideControls = collapsed || windowFullscreen || full != null;
  /** Full screen has one low row for the controls. */
  const low = hideControls;
  const away = useAway(active && (windowFullscreen || full != null) && pickerSlot == null);
  const [bannerHidden, setBannerHidden] = useState(() => {
    try {
      return localStorage.getItem("harbor.multiview.banner-dismissed") === "1";
    } catch {
      return false;
    }
  });
  const dismissBanner = () => {
    setBannerHidden(true);
    try {
      localStorage.setItem("harbor.multiview.banner-dismissed", "1");
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("harbor:immersive", { detail: hideControls }));
  }, [hideControls]);

  useEffect(() => {
    if (!active) return;
    const n = store.slots.filter(Boolean).length;
    const label =
      n > 0
        ? n === 1
          ? t("Watching 1 stream at once")
          : t("Watching {n} streams at once", { n })
        : t("Setting up Multiview");
    return pushActivityHint({ details: label, state: t("Multiview") });
  }, [active, store.slots, t]);

  useEffect(
    () => () => {
      window.dispatchEvent(new CustomEvent("harbor:immersive", { detail: false }));
      void exitWindowFullscreen();
    },
    [],
  );

  const { audioFocus, setAudioFocus } = store;
  const giveBack = useRef<(() => void) | null>(null);
  /** The sound before the first click of a double click, which already moves it. */
  const soundBefore = useRef(0);

  const [volume, setVolume] = useState(readMultiviewVolume);
  /** A tile was clicked: the controls are over the one with the sound. */
  const [opened, setOpened] = useState(false);
  const [subling, setSubling] = useState(false);
  // Without sound it is the tile that had it last.
  const lastSound = useRef(audioFocus);
  if (audioFocus >= 0) lastSound.current = audioFocus;
  const chosen = lastSound.current;
  const busy = usePlaybackStatus() !== "idle";
  const chosenUrl = chosen < layoutSlotCount(store.layout) ? store.slots[chosen]?.url : undefined;
  const sublingWorks = isMacDesktop() || isWindowsDesktop();

  /** Its tile is gone, or another video has Subling: it doesn't go on by itself somewhere else. */
  const sublingOver = subling && (!active || busy || !chosenUrl);
  useEffect(() => {
    if (sublingOver) setSubling(false);
  }, [sublingOver]);
  useEffect(() => {
    if (!active) setOpened(false);
  }, [active]);

  const listen = (slot: number) => {
    if (audioFocus < 0 && volume < HEARD) changeVolume(0.5);
    setAudioFocus(slot);
    setOpened(true);
  };
  const changeVolume = (next: number) => {
    if (next <= 0) return setAudioFocus(-1);
    setVolume(next);
    saveMultiviewVolume(next);
  };

  const showFull = (slot: number, sound: number) => {
    setFull({ slot, sound, subling });
    setAudioFocus(slot);
    setOpened(true);
    giveBack.current ??= borrowWindowFullscreen();
  };
  const leaveFull = useCallback(() => {
    setFull(null);
    giveBack.current?.();
    giveBack.current = null;
  }, []);
  const backToGrid = useCallback(() => {
    if (!full) return;
    setAudioFocus(full.sound);
    // Turned on for this one, it doesn't go on over the tile that has the sound again.
    if (full.sound >= 0 && full.sound !== full.slot && !full.subling) setSubling(false);
    leaveFull();
  }, [full, setAudioFocus, leaveFull]);

  useEffect(() => followSystemFullscreen(), []);

  const wasFullscreen = useRef(windowFullscreen);
  useEffect(() => {
    const switchedOff = wasFullscreen.current && !windowFullscreen;
    wasFullscreen.current = windowFullscreen;
    if (switchedOff) backToGrid();
  }, [windowFullscreen, backToGrid]);

  useEffect(() => {
    if (full && (!active || full.slot >= layoutSlotCount(store.layout))) leaveFull();
  }, [full, active, store.layout, leaveFull]);

  useEffect(() => () => giveBack.current?.(), []);

  useBackSteps(active && (hideControls || pickerSlot != null), () => {
    if (pickerSlot != null) return false;
    if (full) backToGrid();
    else if (windowFullscreen) void exitWindowFullscreen();
    else if (collapsed) setCollapsed(false);
    else return false;
    return true;
  });

  const sublingKey = useRef<(() => void) | null>(null);
  sublingKey.current =
    sublingWorks && !busy && pickerSlot == null && chosenUrl ? () => setSubling((on) => !on) : null;
  // Where it can't hear a channel the shortcut has nothing to do. Say so instead of nothing.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || !shouldHandleGlobalKeyboardEvent(event)) return;
      const chosen = loadStoredSettings().hotkeys ?? {};
      if (findHotkeyMatch(event, chosen, "Player") !== "playerSubling") return;
      event.preventDefault();
      if (sublingWorks) return sublingKey.current?.();
      emitListToast(t("Subling works when you watch a single channel."));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, t, sublingWorks]);

  const { reset, takeQueued } = store;
  // Only these two, not the whole store: that is a new object after every change.
  useEffect(() => {
    if (!active) reset();
  }, [active, reset]);

  useEffect(() => {
    if (active) takeQueued();
  }, [active, takeQueued]);

  const closeSlot = (slot: number) => {
    store.setSlot(slot, null);
    if (slot === chosen) {
      setSubling(false);
      setOpened(false);
    }
    const sound = full ? full.sound : audioFocus;
    if (sound === slot) {
      const next = store.slots.findIndex((c, i) => i !== slot && c != null);
      setAudioFocus(next < 0 ? 0 : next);
    } else if (full) setAudioFocus(sound);
    if (full) leaveFull();
  };

  return (
    <div
      data-harbor-multiview-active={active ? "true" : undefined}
      className={`flex h-full min-h-0 flex-col ${away ? "cursor-none" : ""}`}
    >
      <div
        data-multiview-controls=""
        data-away={away ? "" : undefined}
        inert={full != null}
        className={`flex shrink-0 items-center gap-2 px-6 transition-opacity duration-200 ${
          hideControls ? "py-1" : "pb-3 pt-1"
        } ${away ? "pointer-events-none opacity-0" : ""}`}
      >
        {/* Full screen keeps them, in the low row that is there anyway, so the grid never moves. */}
        {!collapsed && (
          <>
            <div
              className={`flex items-center gap-1 rounded-xl border border-edge-soft/55 bg-elevated ${low ? "p-0" : "p-1"}`}
            >
              {LAYOUTS.filter((l) => layoutSlotCount(l.id) <= maxTiles()).map((l) => {
                const isActive = store.layout === l.id;
                const label =
                  l.id === "1"
                    ? t("Single")
                    : l.id === "2"
                      ? t("Side by side")
                      : l.id === "2v"
                        ? t("Stacked")
                        : l.id === "3"
                          ? t("Triple")
                          : l.id === "2x2"
                            ? t("Quad")
                            : t("{n} channels", { n: l.id === "2x3" ? 6 : 9 });
                return (
                  <button
                    key={l.id}
                    onClick={() => store.setLayout(l.id)}
                    title={label}
                    className={`flex ${low ? "h-[30px]" : "h-9"} items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold transition-colors ${
                      isActive ? "bg-ink text-canvas" : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    {l.id.includes("x") ? (
                      <Grid2x2 size={13} />
                    ) : l.id === "2v" ? (
                      <Rows2 size={13} />
                    ) : (
                      <Square size={12} />
                    )}
                    {l.id === "2v" ? label : l.id}
                  </button>
                );
              })}
            </div>
            {!store.slots.some(Boolean) && lastMultiviewChannels().some(Boolean) && (
              <button
                onClick={store.openLast}
                className={`flex ${low ? "h-8" : "h-9"} items-center gap-2 rounded-xl border border-edge-soft/55 px-4 text-[12.5px] font-semibold text-ink-muted transition-colors hover:text-ink`}
              >
                <History size={15} />
                {t("Open last channels")}
              </button>
            )}
            <select
              value={quality}
              aria-label={t("Picture quality")}
              title={t("Picture quality")}
              onChange={(event) => {
                const next = event.target.value as MultiviewQuality;
                setQuality(next);
                saveMultiviewQuality(next);
              }}
              className={`${low ? "h-8" : "h-9"} rounded-xl border border-edge-soft/55 bg-transparent px-3 text-[12.5px] font-semibold text-ink-muted transition-colors hover:text-ink`}
            >
              <option value="best">{t("Best quality")}</option>
              <option value="balanced">{t("Balanced")}</option>
              <option value="saver">{t("Data saver")}</option>
            </select>
            <button
              onClick={() => store.reset()}
              className={`flex ${low ? "h-8" : "h-9"} items-center gap-2 rounded-xl border border-edge-soft/55 px-4 text-[12.5px] font-semibold text-ink-muted transition-colors hover:border-danger/40 hover:text-danger`}
            >
              <StopCircle size={15} />
              {t("Clear all")}
            </button>
          </>
        )}
        <div className="ms-auto flex items-center gap-1">
          <button
            onClick={() => void toggleWindowFullscreen()}
            title={windowFullscreen ? t("Exit fullscreen") : t("Fullscreen split view")}
            aria-label={windowFullscreen ? t("Exit fullscreen") : t("Enter fullscreen")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-elevated hover:text-ink"
          >
            {windowFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
          <button
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? t("Show controls") : t("Hide controls, full grid")}
            aria-label={collapsed ? t("Show controls") : t("Hide controls")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-elevated hover:text-ink"
          >
            {collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>
          {hideControls && <WindowControls />}
        </div>
      </div>

      {!hideControls && !bannerHidden && (
        <div className="mx-6 mb-3 flex items-start gap-2.5 rounded-xl border border-edge-soft/60 bg-elevated/30 px-3.5 py-2.5">
          <Info size={13} strokeWidth={2.2} className="mt-0.5 shrink-0 text-ink-subtle" />
          <p className="flex-1 text-[11.5px] leading-relaxed text-ink-muted">
            {t(
              'Most IPTV providers cap simultaneous streams per account (commonly 1–2). If a tile drops to "Stream offline" while others play, your provider may be throttling. Try closing a stream and retrying.',
            )}
          </p>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label={t("Dismiss")}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-elevated hover:text-ink"
          >
            <X size={12} strokeWidth={2.4} />
          </button>
        </div>
      )}

      <div
        className={`min-h-0 flex-1 px-6 ${hideControls ? "pb-3" : "pb-6"} ${
          full ? "[&_[role=separator]]:invisible" : ""
        }`}
      >
        <Grid
          layout={store.layout}
          slots={store.slots}
          focusIndex={audioFocus}
          full={full?.slot ?? null}
          away={away}
          split={store.split}
          splitRow={store.splitRow}
          splitRow2={store.splitRow2}
          split3a={store.split3a}
          split3b={store.split3b}
          onPick={(s) => setPickerSlot(s)}
          onClose={closeSlot}
          onFocus={(s, first) => {
            if (first) soundBefore.current = audioFocus;
            listen(s);
          }}
          onMute={() => setAudioFocus(-1)}
          volume={volume}
          chosen={chosen}
          extras={{
            controls: opened,
            sound: {
              volume,
              muted: audioFocus < 0,
              onVolume: (next) => {
                changeVolume(next);
                if (next > 0 && audioFocus < 0) setAudioFocus(chosen);
              },
              onMute: () => (audioFocus < 0 ? listen(chosen) : setAudioFocus(-1)),
            },
            subling: subling && !sublingOver,
            onSubling: sublingWorks && !busy ? () => setSubling((on) => !on) : undefined,
            otherStreams: store.slots
              .slice(0, layoutSlotCount(store.layout))
              .filter((one, at) => at !== chosen && one && accountOf(one.url) === accountOf(chosenUrl ?? ""))
              .length,
            locked: pickerSlot != null,
            busy,
          }}
          onFull={(s, twice) => {
            if (full) backToGrid();
            else showFull(s, twice ? soundBefore.current : audioFocus);
          }}
          maxHeight={QUALITY_HEIGHT[quality]}
          onSplitChange={(pct) => store.setSplit(pct)}
          onSplitRowChange={(pct) => store.setSplitRow(pct)}
          onSplitRow2Change={(pct) => store.setSplitRow2(pct)}
          onSplit3aChange={(pct) => store.setSplit3a(pct)}
          onSplit3bChange={(pct) => store.setSplit3b(pct)}
        />
      </div>

      {pickerSlot != null && (
        <ChannelPicker
          slot={pickerSlot}
          channels={channels}
          epg={epg}
          sources={sources}
          playlists={playlists}
          loading={loading}
          active={active}
          onClose={() => setPickerSlot(null)}
          onPick={(ch) => {
            const wasEmpty = store.slots.every((c) => c == null);
            store.setSlot(pickerSlot, ch);
            if (wasEmpty) setAudioFocus(pickerSlot);
            setPickerSlot(null);
          }}
        />
      )}
    </div>
  );
}
