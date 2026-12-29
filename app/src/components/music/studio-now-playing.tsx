import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { History, Infinity as InfinityIcon } from "lucide-react";
import { IconButton, MenuItem, MenuSeparator, Popover, Toggle } from "@/components/studio";
import { MusicGlyph } from "@/components/icons/music-glyph";
import { Poster } from "@/components/poster";
import { Slider } from "@/components/slider";
import { CastIcon } from "@/components/player/cast-icon";
import { useWindowButtonsOver } from "@/chrome/studio/use-window-buttons-over";
import { useT } from "@/lib/i18n";
import {
  nextMusic,
  playMusic,
  previousMusic,
  seekMusic,
  setMusicQueue,
  setMusicVolume,
  toggleMusicLiked,
  toggleMusicPlayback,
} from "@/lib/music/player";
import { useMusicClock, useMusicPlayback } from "@/lib/music/use-music-playback";
import {
  cycleMusicRepeat,
  setMusicPriorityNext,
  toggleMusicShuffle,
  useMusicTransport,
} from "@/lib/music/transport";
import { musicVolumeCeiling } from "@/lib/music/audio-settings";
import {
  setMusicAppearance,
  useMusicAppearance,
  useMusicArtworkPalette,
} from "@/lib/music/appearance";
import { usePlaylistAutoplay, setPlaylistAutoplayEnabled } from "@/lib/music/playlist-autoplay";
import { musicOriginName, useMusicPlaybackOrigin } from "@/lib/music/playback-origin";
import { readMusicPreference, writeMusicPreference } from "@/lib/music/preferences";
import { queueTrackKey } from "@/lib/music/queue-order";
import { musicTrackQuality } from "@/lib/music/quality";
import { musicSourceName } from "@/lib/music/recovery";
import { artistCreditParts } from "@/lib/music/search-artists";
import type { MusicExploreRequest } from "@/lib/music/navigation";
import type { MusicArtistRef, MusicTrack } from "@/lib/music/types";
import type { LyricLine } from "@/lib/music/lyrics";
import type { LyricTranslationController } from "@/lib/music/use-lyric-translation";
import { getWindowFullscreen } from "@/lib/fullscreen-state";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { sublingOn } from "@/lib/subling/languages";
import type { PageLyrics } from "@/lib/music/subling-page";
import { SublingSong } from "./subling-song";
import { FlowLyrics, type FlowWord } from "./flow/flow-lyrics";
import { MusicArtistLink } from "./music-artist-link";
import { MusicServiceLogo } from "./music-service-logo";
import { MusicLyricTranslationControls } from "./music-lyric-translation-controls";
import { MusicNowSearch } from "./music-now-search";
import { MusicWordCard } from "./music-word-card";
import { QueueSnapshotsDialog } from "./music-queue-snapshots";
import { StudioVisualizerRing } from "./studio-visualizer-ring";
import "./studio-now-playing.css";

export type StudioNowPanel = "queue" | "lyrics" | "history" | "about";
const RING_KEY = "harbor.music.studio-ring.v1";
const BIG_LYRICS_KEY = "harbor.music.big-lyrics.v1";
const ONE_LINE_KEY = "harbor.music.one-line.v1";
const LYRIC_SIZE_KEY = "harbor.music.lyric-size.v1";
const PILL_GLYPHS = {
  queue: "queue",
  lyrics: "lyrics",
  history: "clock",
  about: "info",
} as const;
const LYRIC_STEPS = [0.7, 0.85, 1, 1.15, 1.35];

function timeLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** A light cover is dimmed a little more, so white type stays readable on it (Subling's rule). */
function coverDim(palette: readonly string[]): number {
  const light = palette.map((color) => {
    const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  });
  const mean = light.reduce((sum, value) => sum + value, 0) / Math.max(1, light.length);
  return 0.42 - 0.1 * Math.min(1, Math.max(0, mean - 0.6) / 0.4);
}

function totalMinutes(tracks: readonly MusicTrack[]): number {
  return Math.round(tracks.reduce((sum, track) => sum + (track.durationSeconds || 0), 0) / 60);
}

/** Only this line follows the clock, so a position tick never redraws the panel beside it. */
function StudioNowProgress({
  duration,
  disabled,
  children,
}: {
  duration: number;
  disabled: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  const clock = useMusicClock();
  const [scrub, setScrub] = useState<number | null>(null);
  const dragging = useRef(false);
  const length = Math.max(duration, 1);
  const position = Math.max(0, Math.min(scrub ?? clock, length));
  const commit = (value: number) => {
    if (!dragging.current) return;
    dragging.current = false;
    seekMusic(value);
    setScrub(null);
  };
  return (
    <div className="studio-now-progress">
      <div
        className="studio-now-seek"
        style={{ "--studio-now-fill": `${(position / length) * 100}%` } as CSSProperties}
      >
        <span className="studio-now-seek-rail" aria-hidden="true">
          <span className="studio-now-seek-fill" />
          <span className="studio-now-seek-thumb" />
        </span>
        <input
          type="range"
          min={0}
          max={length}
          step={1}
          value={position}
          disabled={disabled}
          aria-label={t("music.position")}
          aria-valuetext={`${timeLabel(position)} / ${timeLabel(length)}`}
          onPointerDown={(event) => {
            if (event.button !== 0 || disabled) return;
            dragging.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerUp={(event) => commit(Number(event.currentTarget.value))}
          onPointerCancel={() => {
            dragging.current = false;
            setScrub(null);
          }}
          onChange={(event) => {
            const value = Number(event.currentTarget.value);
            if (dragging.current) setScrub(value);
            else seekMusic(value);
          }}
        />
      </div>
      <div className="studio-now-times" dir="ltr">
        <span>{timeLabel(position)}</span>
        {children}
        <span>{timeLabel(length)}</span>
      </div>
    </div>
  );
}

/** Recently played, newest first. Playing one keeps the rest of the history after it. */
function StudioNowHistory({ onArtist }: { onArtist: (track: MusicTrack) => void }) {
  const t = useT();
  const { recents, current } = useMusicPlayback();
  const rows = recents.filter(
    (track) => !(track.id === current?.id && track.connectorId === current?.connectorId),
  );
  if (!rows.length)
    return (
      <div className="studio-now-empty">
        <History size={22} strokeWidth={1.75} aria-hidden="true" />
        <p>{t("studio.music.historyEmpty")}</p>
      </div>
    );
  return (
    <ol className="studio-now-rows">
      {rows.map((track, index) => (
        <li key={`${track.connectorId ?? ""}:${track.id}:${index}`} className="studio-now-row">
          <button
            type="button"
            className="studio-now-row-main"
            onClick={() => void playMusic(track, rows.slice(index)).catch(() => {})}
            aria-label={t("music.playTrack", { title: track.title, artist: track.artist })}
          >
            <span className="studio-now-row-art">
              <Poster
                src={track.artwork}
                seed={track.id}
                ratio="square"
                lazy
                className="w-full [--poster-radius:0px]"
              />
              <span className="studio-now-row-play" aria-hidden="true">
                <MusicGlyph name="play" size={14} />
              </span>
            </span>
            <span className="studio-now-row-copy">
              <strong>{track.title}</strong>
            </span>
          </button>
          <button type="button" className="studio-now-row-artist" onClick={() => onArtist(track)}>
            {track.artist}
          </button>
          <span className="studio-now-row-time" dir="ltr">
            {track.durationLabel}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * The Studio full-screen player, laid out as Subling's: the cover is the ground, the player stands
 * under the cover, and the song's lines move beside it in big type. A side panel holds Up next,
 * History, the listening details and the timing of the lyrics. Every control of the classic window
 * is still here; the ones without a place in the layout sit in the ⋯ menu.
 */
export function StudioNowPlaying({
  inset,
  closing,
  closeRef,
  onClose,
  current,
  display,
  liked,
  panel,
  onPanel,
  lyricsOff,
  karaoke,
  onKaraoke,
  lyricsBody,
  lines,
  lyricOffset,
  lyricsLoading,
  translation,
  onSeekLine,
  aboutBody,
  upNextBody,
  levels,
  karaokeLayer,
  artMenu,
  speakerActive,
  speakerDevice,
  outputLabel,
  onExplore,
  onAudio,
  onSpeakers,
  onSource,
  onQueue,
}: {
  inset: number;
  closing: boolean;
  closeRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  current: MusicTrack;
  display: MusicTrack;
  liked: boolean;
  panel: StudioNowPanel;
  onPanel: (panel: StudioNowPanel) => void;
  lyricsOff: boolean;
  karaoke: boolean;
  onKaraoke: (open: boolean) => void;
  lyricsBody: ReactNode;
  lines: LyricLine[];
  lyricOffset: number;
  lyricsLoading: boolean;
  translation: LyricTranslationController;
  onSeekLine: (index: number) => void;
  aboutBody: ReactNode;
  upNextBody: ReactNode;
  levels: ReactNode;
  karaokeLayer: ReactNode;
  artMenu: { menu: ReactNode; onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void };
  speakerActive: boolean;
  speakerDevice: Parameters<typeof CastIcon>[0]["device"] | null | undefined;
  outputLabel: string | undefined;
  onExplore: (
    kind: MusicExploreRequest["kind"],
    artist?: MusicArtistRef,
    track?: MusicTrack,
  ) => void;
  onAudio: () => void;
  onSpeakers: () => void;
  onSource: () => void;
  onQueue: () => void;
}) {
  const t = useT();
  useWindowButtonsOver();
  const player = useMusicPlayback();
  const transport = useMusicTransport();
  const appearance = useMusicAppearance();
  const origin = useMusicPlaybackOrigin();
  const autoplay = usePlaylistAutoplay();
  const [panelOpen, setPanelOpen] = useState(false);
  const [ring, setRing] = useState(() => readMusicPreference(RING_KEY) === "1");
  const [menuOpen, setMenuOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ art: 320, side: false, lyric: 34 });
  const [bigLyrics, setBigLyrics] = useState(() => readMusicPreference(BIG_LYRICS_KEY) !== "0");
  const [oneLine, setOneLine] = useState(() => readMusicPreference(ONE_LINE_KEY) === "1");
  const [step, setStep] = useState(() => {
    const saved = Number(readMusicPreference(LYRIC_SIZE_KEY) ?? 2);
    return LYRIC_STEPS[saved] ? saved : 2;
  });
  const [word, setWord] = useState<FlowWord | null>(null);
  const closeWord = useCallback(() => setWord(null), []);
  const artSize = fit.art;
  const audibleVolume = useRef(player.volume > 0 ? player.volume : 0.82);
  useEffect(() => {
    if (player.volume > 0) audibleVolume.current = player.volume;
  }, [player.volume]);

  const palette = useMusicArtworkPalette(display.artwork, appearance.artworkColors);
  const dark = palette[0];

  const { settings } = useSettings();
  const child = useActiveKid() != null;
  const [sublingFailed, setSublingFailed] = useState(false);
  const subling = sublingOn(settings) && !child && !sublingFailed;
  const [strip, setStrip] = useState(() => !getWindowFullscreen());
  const songLyrics = useMemo<PageLyrics>(
    () => ({
      of: queueTrackKey(current),
      state: lyricsLoading
        ? "looking"
        : lines.length
          ? "ready"
          : navigator.onLine
            ? "none"
            : "offline",
      lines,
      offset: lyricOffset,
    }),
    [current, lyricsLoading, lines, lyricOffset],
  );
  const showLyrics = bigLyrics && lines.length > 0;
  // Subling's measures at 1920x1080 (cover 648, lines 54), carried to any window.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = stage;
      const side = showLyrics && width >= 900;
      const room = height - 432 - (ring ? 40 : 0);
      const wide = side ? width * 0.3375 : width - 48;
      const art = Math.max(150, Math.min(720, Math.floor(Math.min(room, wide))));
      const text = side ? width - art - width * 0.103 : width - 48;
      const lyric = Math.max(24, Math.min(72, Math.min(text * 0.0545, height * 0.05)));
      setFit((was) =>
        was.art === art && was.side === side && was.lyric === lyric ? was : { art, side, lyric },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [showLyrics, ring]);

  const openPanel = (next: StudioNowPanel) => {
    setSearching(false);
    if (panelOpen && panel === next) {
      setPanelOpen(false);
      return;
    }
    onPanel(next);
    setPanelOpen(true);
  };

  const playing = player.phase === "playing";
  const resolving = player.phase === "resolving";
  const duration = Math.max(player.duration || current.durationSeconds || 0, 1);
  const ceiling = musicVolumeCeiling(current.connectorId);
  const quality = musicTrackQuality(current);
  const position = player.queueIndex >= 0 && player.queue.length > 1;
  const upcoming = player.queueIndex >= 0 ? player.queue.slice(player.queueIndex + 1) : [];
  const originName = origin ? musicOriginName(origin) : "";
  const fromLabel =
    origin?.kind === "playlist" || (origin?.kind === "spotify" && origin.collection === "playlist")
      ? t("studio.music.fromPlaylist")
      : origin?.kind === "catalog" && origin.item.kind === "artist"
        ? t("studio.music.fromArtist")
        : origin?.kind === "catalog" && origin.item.kind === "album"
          ? t("studio.music.fromAlbum")
          : t("studio.music.playingFrom");
  const heading = originName || display.album || musicSourceName(current);
  const repeatLabel =
    transport.repeat === "one"
      ? t("music.transport.repeatOne")
      : transport.repeat === "all"
        ? t("music.transport.repeatAll")
        : t("music.transport.repeat");
  const pills: { id: StudioNowPanel; label: string }[] = [
    { id: "queue", label: t("music.now.next") },
    { id: "lyrics", label: t("Lyrics") },
    { id: "history", label: t("studio.music.history") },
    { id: "about", label: t("studio.music.details") },
  ];

  const toggleRing = () => {
    setRing((on) => {
      writeMusicPreference(RING_KEY, on ? "0" : "1");
      return !on;
    });
  };
  const closeMenu = () => setMenuOpen(false);
  const toggleBigLyrics = () =>
    setBigLyrics((on) => {
      writeMusicPreference(BIG_LYRICS_KEY, on ? "0" : "1");
      return !on;
    });
  const pickOneLine = (on: boolean) => {
    writeMusicPreference(ONE_LINE_KEY, on ? "1" : "0");
    setOneLine(on);
  };
  const pickStep = (next: number) => {
    if (!LYRIC_STEPS[next]) return;
    writeMusicPreference(LYRIC_SIZE_KEY, String(next));
    setStep(next);
  };
  const style = {
    insetInlineStart: subling ? 0 : inset,
    "--k": Math.max(0.8, Math.min(1.4, artSize / 463)),
    ...(dark
      ? {
          "--studio-now-ground": `color-mix(in srgb, ${dark} 50%, #121212)`,
        }
      : {}),
  } as CSSProperties;

  return (
    <>
      <section
        className="studio-now"
        data-now-playing
        data-studio-now
        data-closing={closing ? "1" : undefined}
        data-panel-open={panelOpen ? "1" : undefined}
        data-lyrics={showLyrics ? "1" : undefined}
        data-side={fit.side ? "1" : undefined}
        data-subling={subling ? "1" : undefined}
        data-strip={strip || menuOpen || panelOpen ? "1" : undefined}
        style={style}
        aria-label={t("music.now.title")}
      >
        {subling && (
          <SublingSong
            lyrics={songLyrics}
            onClose={onClose}
            onStrip={setStrip}
            onFail={() => setSublingFailed(true)}
          />
        )}
        <div className="studio-now-tint" aria-hidden="true">
          {appearance.artworkColors && display.artwork && (
            <img
              key={display.artwork}
              src={display.artwork}
              alt=""
              style={{ "--dim": coverDim(palette) } as CSSProperties}
            />
          )}
        </div>
        <div data-tauri-drag-region className="studio-now-drag" aria-hidden="true" />
        <header className="studio-now-header">
          {subling ? (
            <button
              ref={closeRef}
              type="button"
              className="studio-now-back"
              title={t("music.now.collapse")}
              onClick={onClose}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.5 6l4.5 4.5L12.5 6" />
              </svg>
              {t("studio.music.backToPier")}
            </button>
          ) : (
            <>
              <IconButton
                ref={closeRef}
                label={t("music.now.collapse")}
                icon={<MusicGlyph name="collapse" size={20} />}
                onClick={onClose}
              />
              <div className="studio-now-origin">
                <span>{fromLabel}</span>
                <button
                  type="button"
                  onClick={() => onExplore(display.album ? "album" : "artist")}
                  title={heading}
                >
                  {heading}
                </button>
              </div>
            </>
          )}
          <div className="studio-now-header-actions">
            {!subling && (
              <IconButton
                label={t("studio.music.ring")}
                aria-pressed={ring}
                data-on={ring || undefined}
                icon={<MusicGlyph name="waveform" size={19} />}
                onClick={toggleRing}
              />
            )}
            <IconButton
              ref={moreRef}
              label={t("More options")}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              icon={<MusicGlyph name="more" size={20} />}
              onClick={() => setMenuOpen((open) => !open)}
            />
            <Popover anchorRef={moreRef} open={menuOpen} onClose={closeMenu} width={248}>
              <MenuItem
                icon={<MusicGlyph name="search" size={16} />}
                label={t("music.searchPlaceholder")}
                onSelect={() => {
                  closeMenu();
                  setPanelOpen(true);
                  setSearching(true);
                }}
              />
              <MenuItem
                icon={<MusicGlyph name="queue" size={16} />}
                label={t("music.transport.openQueue")}
                onSelect={() => {
                  closeMenu();
                  onQueue();
                }}
              />
              {subling &&
                pills.map((pill) => (
                  <MenuItem
                    key={pill.id}
                    icon={<MusicGlyph name={PILL_GLYPHS[pill.id]} size={16} />}
                    label={pill.id === "lyrics" ? t("Lyric sync") : pill.label}
                    onSelect={() => {
                      closeMenu();
                      setSearching(false);
                      onPanel(pill.id);
                      setPanelOpen(true);
                    }}
                  />
                ))}
              <MenuItem
                icon={<MusicGlyph name="microphone" size={16} />}
                label={t("Karaoke")}
                checked={karaoke}
                disabled={lyricsOff}
                onSelect={() => {
                  closeMenu();
                  onKaraoke(!karaoke);
                }}
              />
              <MenuItem
                icon={<MusicGlyph name="video" size={16} />}
                label={t("music.now.videos")}
                onSelect={() => {
                  closeMenu();
                  onExplore("videos");
                }}
              />
              <MenuSeparator />
              <MenuItem
                icon={<MusicGlyph name="artist" size={16} />}
                label={t("music.now.exploreArtist")}
                onSelect={() => {
                  closeMenu();
                  onExplore("artist");
                }}
              />
              {display.album && (
                <MenuItem
                  icon={<MusicGlyph name="album" size={16} />}
                  label={t("studio.music.goToAlbum")}
                  onSelect={() => {
                    closeMenu();
                    onExplore("album");
                  }}
                />
              )}
              <MenuItem
                icon={<MusicServiceLogo source={current.connectorId ?? ""} size={16} />}
                label={t("music.source.another")}
                onSelect={() => {
                  closeMenu();
                  onSource();
                }}
              />
              <MenuSeparator />
              <MenuItem
                icon={<MusicGlyph name="palette" size={16} />}
                label={t("music.now.colors")}
                checked={appearance.artworkColors}
                onSelect={() => setMusicAppearance({ artworkColors: !appearance.artworkColors })}
              />
              <MenuItem
                icon={<MusicGlyph name="waveform" size={16} />}
                label={t("music.quality.levels")}
                checked={appearance.levels}
                onSelect={() => setMusicAppearance({ levels: !appearance.levels })}
              />
              <MenuItem
                icon={<MusicGlyph name="levels" size={16} />}
                label={t("music.now.visualizer")}
                checked={appearance.dockVisualizer}
                onSelect={() => setMusicAppearance({ dockVisualizer: !appearance.dockVisualizer })}
              />
              <MenuSeparator />
              <MenuItem
                icon={<MusicGlyph name="speaker" size={16} />}
                label={outputLabel ?? t("music.now.output")}
                onSelect={() => {
                  closeMenu();
                  onSpeakers();
                }}
              />
              <MenuItem
                icon={<MusicGlyph name="audio-settings" size={16} />}
                label={t("music.audio.title")}
                onSelect={() => {
                  closeMenu();
                  onAudio();
                }}
              />
            </Popover>
          </div>
        </header>

        <div className="studio-now-body">
          {!subling && (
            <div ref={stageRef} className="studio-now-stage">
              <div className="studio-now-column" style={{ width: artSize }}>
                {artMenu.menu}
                <div className="studio-now-art-wrap" style={{ width: artSize, height: artSize }}>
                  <StudioVisualizerRing
                    track={current}
                    playing={playing}
                    enabled={ring}
                    size={artSize}
                  />
                  <div
                    key={`${current.connectorId ?? ""}:${current.id}`}
                    className="studio-now-art"
                    onContextMenu={artMenu.onContextMenu}
                  >
                    <Poster
                      src={display.artwork}
                      seed={`track:${current.connectorId}:${current.id}`}
                      ratio="square"
                      className="w-full [--poster-radius:0px]"
                    />
                  </div>
                </div>
                <div className="studio-now-meta">
                  <div className="studio-now-title-row">
                    {/* Not an h2: the kit gives every heading its own size. */}
                    <div
                      key={display.title}
                      role="heading"
                      aria-level={2}
                      className="studio-now-title"
                      title={display.title}
                    >
                      {display.title}
                    </div>
                    <IconButton
                      label={t(liked ? "music.unsaveTrack" : "music.saveTrack")}
                      aria-pressed={liked}
                      data-on={liked || undefined}
                      className="studio-now-like"
                      icon={<MusicGlyph name={liked ? "heart-filled" : "heart"} size={19} />}
                      onClick={() => toggleMusicLiked(current)}
                    />
                  </div>
                  <div className="studio-now-byline">
                    <div className="studio-now-artist">
                      <MusicArtistLink
                        name={
                          artistCreditParts(current.artist).length > 1
                            ? current.artist
                            : display.artist
                        }
                        track={current}
                        onArtist={(name) =>
                          onExplore("artist", undefined, { ...display, artist: name })
                        }
                      />
                    </div>
                    {display.album && (
                      <button
                        type="button"
                        className="studio-now-album"
                        onClick={() => onExplore("album")}
                      >
                        {display.album}
                      </button>
                    )}
                  </div>
                </div>
                <StudioNowProgress duration={duration} disabled={resolving}>
                  <div className="studio-now-format">
                    <button
                      type="button"
                      onClick={onSource}
                      className="studio-now-source"
                      aria-label={t("music.source.another")}
                      title={musicSourceName(current)}
                    >
                      <MusicServiceLogo
                        source={current.connectorId ?? ""}
                        itemId={current.id}
                        size={14}
                      />
                    </button>
                    {[
                      quality?.format ?? quality?.label,
                      position
                        ? t("studio.music.positionOf", {
                            index: player.queueIndex + 1,
                            count: player.queue.length,
                          })
                        : null,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </div>
                </StudioNowProgress>
                <div className="studio-now-transport">
                  <IconButton
                    label={t("music.transport.shuffle")}
                    aria-pressed={transport.shuffle}
                    data-on={transport.shuffle || undefined}
                    icon={<MusicGlyph name="shuffle" size={24} />}
                    onClick={toggleMusicShuffle}
                  />
                  <IconButton
                    label={t("music.previous")}
                    size="lg"
                    icon={<MusicGlyph name="previous" size={30} />}
                    onClick={() => void previousMusic()}
                  />
                  <button
                    type="button"
                    className="studio-now-play"
                    onClick={toggleMusicPlayback}
                    disabled={resolving}
                    aria-label={t(playing ? "music.pause" : "music.play")}
                  >
                    {resolving ? (
                      <MusicGlyph name="loading" size={40} className="animate-spin" />
                    ) : (
                      <MusicGlyph name={playing ? "pause" : "play"} size={44} />
                    )}
                  </button>
                  <IconButton
                    label={t("music.next")}
                    size="lg"
                    icon={<MusicGlyph name="next" size={30} />}
                    onClick={() => void nextMusic()}
                  />
                  <IconButton
                    label={repeatLabel}
                    aria-pressed={transport.repeat !== "off"}
                    data-on={transport.repeat !== "off" || undefined}
                    icon={
                      <MusicGlyph
                        name={transport.repeat === "one" ? "repeat-one" : "repeat"}
                        size={24}
                      />
                    }
                    onClick={cycleMusicRepeat}
                  />
                </div>
                <div className="studio-now-footer">
                  <div className="studio-now-volume">
                    <IconButton
                      label={t(player.volume > 0 ? "music.mute" : "music.unmute")}
                      aria-pressed={player.volume === 0}
                      disabled={speakerActive}
                      icon={
                        <MusicGlyph
                          name={player.volume === 0 ? "volume-mute" : "volume-high"}
                          size={18}
                        />
                      }
                      onClick={() => setMusicVolume(player.volume > 0 ? 0 : audibleVolume.current)}
                    />
                    <Slider
                      value={player.volume}
                      min={0}
                      max={ceiling}
                      step={0.02}
                      onChange={setMusicVolume}
                      disabled={speakerActive}
                      ariaLabel={t("music.volume")}
                      className="block w-full"
                    />
                  </div>
                  <div className="studio-now-footer-actions">
                    <IconButton
                      label={t("Lyrics")}
                      aria-pressed={bigLyrics}
                      data-on={bigLyrics || undefined}
                      icon={<MusicGlyph name="microphone" size={18} />}
                      onClick={toggleBigLyrics}
                    />
                    <IconButton
                      label={t("music.now.next")}
                      aria-pressed={panelOpen && panel === "queue"}
                      data-on={(panelOpen && panel === "queue") || undefined}
                      icon={<MusicGlyph name="queue" size={18} />}
                      onClick={() => openPanel("queue")}
                    />
                    <IconButton
                      label={
                        speakerActive && speakerDevice
                          ? `${t("music.cast.title")} · ${speakerDevice.name}`
                          : t("music.cast.title")
                      }
                      data-on={speakerActive || undefined}
                      icon={
                        speakerActive && speakerDevice ? (
                          <span className="music-dock-device size-6">
                            <CastIcon device={speakerDevice} size={24} />
                          </span>
                        ) : (
                          <MusicGlyph name="speaker" size={18} />
                        )
                      }
                      onClick={onSpeakers}
                    />
                    <IconButton
                      label={t("music.audio.title")}
                      icon={<MusicGlyph name="audio-settings" size={18} />}
                      onClick={onAudio}
                    />
                  </div>
                </div>
              </div>
              {showLyrics && (
                <div className="studio-now-song">
                  <FlowLyrics
                    key={`${current.connectorId ?? ""}:${current.id}`}
                    lines={lines}
                    offset={lyricOffset}
                    translations={translation.lines}
                    size={Math.round(fit.lyric * LYRIC_STEPS[step])}
                    one={oneLine}
                    onSeek={onSeekLine}
                    onWord={setWord}
                    className="studio-now-flow"
                  />
                </div>
              )}
            </div>
          )}

          {panelOpen && (
            <aside className="studio-now-panel" aria-label={t("music.now.details")}>
              <div className="studio-now-panel-head">
                <div
                  className="studio-now-pills"
                  role="tablist"
                  aria-label={t("music.now.details")}
                >
                  {pills.map((pill) => (
                    <button
                      key={pill.id}
                      type="button"
                      role="tab"
                      aria-selected={!searching && panel === pill.id}
                      onClick={() => {
                        setSearching(false);
                        onPanel(pill.id);
                      }}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
                <IconButton
                  label={t("common.close")}
                  size="sm"
                  icon={<MusicGlyph name="close" size={16} />}
                  onClick={() => {
                    setSearching(false);
                    setPanelOpen(false);
                  }}
                />
              </div>
              <div
                key={searching ? "search" : panel}
                className="studio-now-panel-body"
                data-panel={searching ? "search" : panel}
                role="tabpanel"
              >
                {searching ? (
                  <MusicNowSearch onClose={() => setSearching(false)} />
                ) : panel === "lyrics" ? (
                  lyricsBody
                ) : panel === "history" ? (
                  <StudioNowHistory onArtist={(track) => onExplore("artist", undefined, track)} />
                ) : panel === "about" ? (
                  <>
                    {levels}
                    {aboutBody}
                  </>
                ) : (
                  <>
                    <p className="studio-now-label">{t("music.queue.nowPlaying")}</p>
                    <div className="studio-now-row" data-current="1">
                      <span className="studio-now-row-main">
                        <span className="studio-now-row-art">
                          <Poster
                            src={display.artwork}
                            seed={current.id}
                            ratio="square"
                            className="w-full [--poster-radius:0px]"
                          />
                          <span className="studio-now-bars" data-paused={!playing || undefined}>
                            <i />
                            <i />
                            <i />
                          </span>
                        </span>
                        <span className="studio-now-row-copy">
                          <strong>{display.title}</strong>
                          <span>{display.artist}</span>
                        </span>
                      </span>
                      <IconButton
                        label={t(playing ? "music.pause" : "music.play")}
                        size="sm"
                        icon={<MusicGlyph name={playing ? "pause" : "play"} size={15} />}
                        onClick={toggleMusicPlayback}
                      />
                    </div>
                    <div className="studio-now-next-head">
                      <div>
                        <p>
                          {originName
                            ? t("studio.music.nextFrom", { name: originName })
                            : t("music.row.upNext")}
                        </p>
                        <span>
                          {t("studio.music.queueSummary", {
                            count: upcoming.length,
                            minutes: totalMinutes(upcoming),
                          })}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={!upcoming.length}
                        onClick={() => {
                          setMusicPriorityNext(null);
                          setMusicQueue(
                            player.queueIndex >= 0
                              ? player.queue.slice(0, player.queueIndex + 1)
                              : [],
                          );
                        }}
                      >
                        {t("Clear")}
                      </button>
                    </div>
                    {upNextBody}
                  </>
                )}
              </div>
              {!searching && panel === "queue" && (
                <div className="studio-now-panel-foot">
                  <div className="studio-now-autoplay">
                    <span className="studio-now-autoplay-icon" aria-hidden="true">
                      <InfinityIcon size={18} strokeWidth={1.75} />
                    </span>
                    <span className="studio-now-autoplay-copy">
                      <strong>{t("studio.music.autoplay")}</strong>
                      <span>{t("studio.music.autoplayHint")}</span>
                    </span>
                    <Toggle
                      checked={autoplay}
                      onChange={setPlaylistAutoplayEnabled}
                      label={t("music.autoplay.similar")}
                    />
                  </div>
                  <button
                    type="button"
                    className="studio-now-save"
                    disabled={!player.current}
                    onClick={() => setSaving(true)}
                  >
                    {t("studio.music.saveQueue")}
                  </button>
                </div>
              )}
            </aside>
          )}
        </div>
        {!subling && (
          <footer className="studio-now-foot">
            {showLyrics ? (
              <>
                <button type="button" aria-pressed={!oneLine} onClick={() => pickOneLine(false)}>
                  {t("studio.music.allLyrics")}
                </button>
                <button type="button" aria-pressed={oneLine} onClick={() => pickOneLine(true)}>
                  {t("studio.music.oneLine")}
                </button>
                <button
                  type="button"
                  className="studio-now-size"
                  aria-label={t("Smaller text")}
                  title={t("Smaller text")}
                  disabled={step === 0}
                  onClick={() => pickStep(step - 1)}
                >
                  A
                </button>
                <button
                  type="button"
                  className="studio-now-size"
                  data-big="1"
                  aria-label={t("Larger text")}
                  title={t("Larger text")}
                  disabled={step === LYRIC_STEPS.length - 1}
                  onClick={() => pickStep(step + 1)}
                >
                  A
                </button>
                <span className="studio-now-foot-gap" />
                <MusicLyricTranslationControls translation={translation} />
                <button
                  type="button"
                  aria-pressed={panelOpen && panel === "lyrics"}
                  onClick={() => openPanel("lyrics")}
                >
                  {t("Lyric sync")}
                </button>
              </>
            ) : (
              bigLyrics && (
                <p role="status">
                  {t(lyricsLoading ? "Finding lyrics" : "No lyrics for this track")}
                </p>
              )
            )}
          </footer>
        )}
        {word && <MusicWordCard word={word} target={translation.target} onClose={closeWord} />}
        {karaokeLayer}
      </section>
      {saving && <QueueSnapshotsDialog onClose={() => setSaving(false)} />}
    </>
  );
}
