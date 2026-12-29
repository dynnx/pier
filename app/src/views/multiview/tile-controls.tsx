import "@/components/player/studio/studio-player.css";
import { Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BarButton,
  MenuPanel,
  MenuRow,
  PageHeader,
  useStudioMenu,
} from "@/components/player/studio/menu-parts";
import { renderControl, type ControlContext } from "@/components/player/transport/control-renderer";
import { SublingSwitch, type ExtraButtonStyle } from "@/components/player/transport/extra-controls";
import { GoToLive, LiveBadge, LiveSeekBar } from "@/components/player/transport/live-controls";
import { Tooltip } from "@/components/player/transport/tooltip";
import { pushBackHandler } from "@/lib/back-intercept";
import { findHotkeyMatch, shouldHandleGlobalKeyboardEvent } from "@/lib/hotkeys";
import { useT } from "@/lib/i18n";
import type { TileBridge } from "@/lib/multiview/tile-bridge";
import { emptySnapshot, type PlayerSnapshot } from "@/lib/player/bridge";
import { useSettings } from "@/lib/settings";
import { sublingShown } from "@/lib/subling/shown";

const VOLUME_STEP = 0.05;
/** Narrower than this, the speaker has no slider and the way back to live sits beside the bar. */
const WIDE_PX = 470;
/** A stream that keeps less has nothing worth going back to. */
const LEAST_BACK_SEC = 45;
const MOST_BACK_SEC = 300;
const MENU_PX = 240;
/** What has keys of its own. */
const OWN_KEYS = "button, a, input, select, textarea, [role=separator], [role=slider], [role=menu]";

const nothing = () => {};

const SublingBarButton: ExtraButtonStyle = ({ onClick = nothing, ariaLabel, active, children }) => (
  <BarButton label={ariaLabel} active={active} onClick={onClick}>
    {children}
  </BarButton>
);
const SUBLING = { Button: SublingBarButton, iconSize: 19 };

/** What the bar shows changed. The clock runs by itself (playback-clock.ts). */
function looksOther(a: PlayerSnapshot, b: PlayerSnapshot): boolean {
  return (
    a.status !== b.status ||
    Math.floor(a.durationSec) !== Math.floor(b.durationSec) ||
    a.audioTracks !== b.audioTracks ||
    a.subtitleTracks !== b.subtitleTracks
  );
}

export function useTileSnapshot(bridge: TileBridge | null): PlayerSnapshot {
  const [snap, setSnap] = useState(emptySnapshot);
  useEffect(() => {
    setSnap(emptySnapshot);
    return bridge?.subscribe((next) => setSnap((now) => (looksOther(now, next) ? next : now)));
  }, [bridge]);
  return snap;
}

export type TileSound = {
  volume: number;
  muted: boolean;
  onVolume: (volume: number) => void;
  onMute: () => void;
};

export function TileControls({
  bridge,
  snap,
  width,
  full,
  shown,
  locked,
  clock,
  sound,
  subling,
  onSubling,
  onFull,
  onMenu,
}: {
  bridge: TileBridge;
  snap: PlayerSnapshot;
  width: number;
  full: boolean;
  shown: boolean;
  /** The channel window is open over the tiles. */
  locked: boolean;
  /** The one clock of the player's parts is this tile's: not while another video is open. */
  clock: boolean;
  sound: TileSound;
  subling: boolean;
  /** Missing where Subling can't hear a channel. */
  onSubling?: () => void;
  onFull: () => void;
  onMenu: (open: boolean) => void;
}) {
  const { settings } = useSettings();
  // The second click of a double click is still meant for the picture.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 400);
    return () => window.clearTimeout(timer);
  }, []);
  const wide = width >= WIDE_PX;
  const playing = snap.status !== "paused";
  const reach = bridge.reach();
  const back = reach ? reach.end - reach.start : 0;
  const canGoBack = clock && back >= LEAST_BACK_SEC;
  const toggle = () => (playing ? bridge.pause() : void bridge.play());

  const latest = useRef({ toggle, sound, onFull, locked, hotkeys: settings.hotkeys });
  latest.current = { toggle, sound, onFull, locked, hotkeys: settings.hotkeys };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const now = latest.current;
      if (now.locked || event.defaultPrevented || !shouldHandleGlobalKeyboardEvent(event)) return;
      const id = findHotkeyMatch(event, now.hotkeys ?? {}, "Player");
      const target = event.target instanceof Element ? event.target.closest(OWN_KEYS) : null;
      const plain = event.key === " " || event.key === "Enter" || event.key.startsWith("Arrow");
      if (!id || (target && plain)) return;
      const { volume, muted, onVolume, onMute } = now.sound;
      const step = (by: number) =>
        onVolume(Math.round(Math.max(0, Math.min(1, volume + by)) * 100) / 100);
      if (id === "playerVolumeUp") step(VOLUME_STEP);
      else if (id === "playerVolumeDown") {
        if (!muted) step(-VOLUME_STEP);
      } else if (id === "playerPlayPause" || id === "playerMute" || id === "playerFullscreen") {
        if (!event.repeat) {
          if (id === "playerPlayPause") now.toggle();
          else if (id === "playerMute") onMute();
          else now.onFull();
        }
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const ctx: ControlContext = {
    snap: { ...snap, volume: sound.volume, muted: sound.muted },
    capabilities: bridge.capabilities(),
    engine: "html5",
    fullscreen: full,
    playing,
    active: true,
    tight: true,
    compact: true,
    mid: true,
    isLiveChannel: true,
    volumeStyle: wide ? "slider" : "icon-only",
    drawMode: false,
    hideOthersDrawings: false,
    showDraw: false,
    showEpisodeNav: false,
    hasPrevEp: false,
    hasNextEp: false,
    canPickAnother: false,
    seekBackStepSec: 10,
    seekForwardStepSec: 10,
    onPlayPause: toggle,
    onMute: sound.onMute,
    onVolume: sound.onVolume,
    onFullscreen: onFull,
    onSeek: (sec) => bridge.seek(sec),
    onSeekStep: nothing,
    onAudio: bridge.setAudioTrack,
    onSubtitle: bridge.setSubtitleTrack,
    onSubDelay: nothing,
    onAudioDelay: nothing,
    onAddSubtitle: async () => false,
    onRate: nothing,
    onPiP: nothing,
    onCast: nothing,
    onToggleDraw: nothing,
    onToggleHideOthers: nothing,
    onClearDraw: nothing,
    onScreenshot: nothing,
    onPickAnother: nothing,
    onPrevEp: nothing,
    onNextEp: nothing,
    setAudioMenuOpen: nothing,
    setSubtitleMenuOpen: nothing,
    setSpeedMenuOpen: nothing,
    setAspectMenuOpen: nothing,
    setChapterMenuOpen: nothing,
    setAnime4kMenuOpen: nothing,
  };

  const goToLive = canGoBack && <GoToLive durationSec={snap.durationSec} onSeek={bridge.seek} />;

  return (
    <div
      data-tile-controls={locked ? "" : "keys"}
      data-away={shown ? undefined : ""}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className={`studio-transport pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/45 to-transparent pt-8 text-white transition-[opacity,visibility] duration-200 motion-reduce:transition-none ${
        full ? "px-5 pb-3" : "px-2 pb-1"
      } ${shown ? "" : "invisible opacity-0"} ${ready ? "" : "[&_*]:!pointer-events-none"}`}
    >
      {canGoBack && (
        <div className="flex items-center gap-3 px-2">
          <div className="-my-2 min-w-0 flex-1">
            <LiveSeekBar
              durationSec={snap.durationSec}
              onSeek={bridge.seek}
              active={shown}
              windowSec={Math.min(MOST_BACK_SEC, back)}
            />
          </div>
          {!wide && <div className="pointer-events-auto flex">{goToLive}</div>}
        </div>
      )}
      <div className="pointer-events-auto flex h-10 items-center gap-1">
        {renderControl("play-pause", ctx)}
        {renderControl("volume", { ...ctx, tight: false })}
        {bridge.isLive() && width >= 300 && (
          <div className="ms-1 flex min-w-0 items-center gap-4 overflow-hidden whitespace-nowrap">
            <LiveBadge />
            {wide && goToLive}
          </div>
        )}
        <div className="ms-auto flex shrink-0 items-center gap-1">
          <TileMenu bridge={bridge} snap={snap} onMenu={onMenu} />
          {onSubling && (subling || sublingShown(settings)) && (
            <SublingSwitch ctx={SUBLING} on={subling} onSwitch={onSubling} />
          )}
        </div>
      </div>
    </div>
  );
}

type Page = "root" | "quality" | "audio" | "subtitles";

/** What this stream lets one choose. Gone when that is nothing. */
function TileMenu({
  bridge,
  snap,
  onMenu,
}: {
  bridge: TileBridge;
  snap: PlayerSnapshot;
  onMenu: (open: boolean) => void;
}) {
  const t = useT();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const menu = useStudioMenu([buttonRef, panelRef], onMenu);
  const [page, setPage] = useState<Page>("root");
  const [place, setPlace] = useState({ left: 0, top: 0, room: 0 });
  const [, redraw] = useState(0);
  const { open, mounted, close } = menu;

  // Under the button's own tile the list would be cut off, so it lies over the whole window.
  const toggle = () => {
    const at = buttonRef.current!.getBoundingClientRect();
    const left = Math.min(window.innerWidth - 12, Math.max(MENU_PX + 12, at.right));
    setPlace({ left, top: at.top, room: Math.max(120, at.top - 22) });
    setPage("root");
    menu.toggle();
  };

  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", close);
    const drop = pushBackHandler(() => {
      close();
      return true;
    });
    const button = buttonRef.current;
    return () => {
      window.removeEventListener("resize", close);
      drop();
      if (panelRef.current?.contains(document.activeElement)) button?.focus();
    };
  }, [open, close]);

  // The keyboard goes with it, page by page.
  useEffect(() => {
    if (open && mounted) panelRef.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [open, mounted, page]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const rows = [...(panelRef.current?.querySelectorAll("button") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    rows[(at + step + rows.length) % rows.length]?.focus();
  };

  const qualities = bridge.qualities();
  const quality = bridge.quality();
  const { audioTracks, subtitleTracks } = snap;
  const audio = audioTracks.find((track) => track.selected);
  const subtitle = subtitleTracks.find((track) => track.selected);
  const choices = {
    quality: qualities.length > 1,
    audio: audioTracks.length > 1,
    subtitles: subtitleTracks.length > 0,
  };
  if (!choices.quality && !choices.audio && !choices.subtitles) return null;
  const home = () => setPage("root");
  const choose = (act: () => void) => () => {
    act();
    redraw((n) => n + 1);
  };

  return (
    <>
      <Tooltip label={t("Settings")} hidden={open}>
        <BarButton
          buttonRef={buttonRef}
          label={t("Settings")}
          active={open}
          expanded={open}
          onClick={toggle}
        >
          <Settings2 strokeWidth={1.9} />
        </BarButton>
      </Tooltip>
      {mounted &&
        createPortal(
          <div
            className="fixed z-[210]"
            style={{ left: place.left, top: place.top }}
            dir="ltr"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={onKeyDown}
          >
            <MenuPanel
              panelRef={panelRef}
              open={open}
              width={MENU_PX}
              maxHeight={place.room}
              label={t("Settings")}
            >
              <div dir={document.documentElement.dir || undefined} className="overflow-y-auto">
                {page === "root" && (
                  <>
                    {choices.quality && (
                      <MenuRow
                        label={t("Quality")}
                        value={qualities.find((one) => one.id === quality)?.label ?? t("Auto")}
                        chevron
                        onSelect={() => setPage("quality")}
                      />
                    )}
                    {choices.audio && (
                      <MenuRow
                        label={t("Audio track")}
                        value={audio?.label}
                        chevron
                        onSelect={() => setPage("audio")}
                      />
                    )}
                    {choices.subtitles && (
                      <MenuRow
                        label={t("Subtitles")}
                        value={subtitle?.label ?? t("Off")}
                        chevron
                        onSelect={() => setPage("subtitles")}
                      />
                    )}
                  </>
                )}
                {page === "quality" && (
                  <>
                    <PageHeader title={t("Quality")} onBack={home} />
                    <MenuRow
                      label={t("Auto")}
                      checked={quality === -1}
                      onSelect={choose(() => bridge.setQuality(-1))}
                    />
                    {qualities.map((one) => (
                      <MenuRow
                        key={one.id}
                        label={one.label}
                        checked={one.id === quality}
                        onSelect={choose(() => bridge.setQuality(one.id))}
                      />
                    ))}
                  </>
                )}
                {page === "audio" && (
                  <>
                    <PageHeader title={t("Audio track")} onBack={home} />
                    {audioTracks.map((track) => (
                      <MenuRow
                        key={track.id}
                        label={track.label}
                        checked={track.selected}
                        onSelect={choose(() => bridge.setAudioTrack(track.id))}
                      />
                    ))}
                  </>
                )}
                {page === "subtitles" && (
                  <>
                    <PageHeader title={t("Subtitles")} onBack={home} />
                    <MenuRow
                      label={t("Off")}
                      checked={!subtitle}
                      onSelect={choose(() => bridge.setSubtitleTrack(null))}
                    />
                    {subtitleTracks.map((track) => (
                      <MenuRow
                        key={track.id}
                        label={track.label}
                        checked={track.selected}
                        onSelect={choose(() => bridge.setSubtitleTrack(track.id))}
                      />
                    ))}
                  </>
                )}
              </div>
            </MenuPanel>
          </div>,
          document.body,
        )}
    </>
  );
}
