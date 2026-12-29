import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { findHotkeyMatch, isTypingTarget } from "@/lib/hotkeys";
import type { PlayerBridge, PlayerSeekPrecision } from "@/lib/player/bridge";
import { usePlayerControlsInset } from "@/lib/player/controls-inset";
import { isLivePlaybackSrc } from "@/lib/player/live-src";
import { pushBackHandler } from "@/lib/back-intercept";
import { useSettings } from "@/lib/settings";
import {
  connectPlayer,
  installSublingHost,
  type OverlayStatus,
  type SublingWindow,
} from "@/lib/subling/host";
import { channelLanguage, withOff } from "@/lib/subling/live-subs";
import { offerMade } from "@/lib/subling/made-offer";
import { readInVideo } from "@/lib/subling/levels";
import { metInVideo } from "@/lib/subling/met-now";
import { SublingPlayerLink, type LinkInput, type LiveStatus } from "@/lib/subling/player-link";
import { setSublingLineShown, startSublingEngine } from "@/lib/subling/state";
import { touchInFrame, touchOnPlayer } from "@/lib/subling/touch";
import type { PlayerSrc } from "@/lib/view";
import { LiveSubsChip } from "./live-subs-chip";
import { PlayerQuestionCard } from "./player-question-card";

const TOP_BAR_PX = 76;
// In the page the title stands under the picture, so nothing is up there.
const PAGE_TOP_PX = 8;
const CONTROLS = "button, a, input, select, textarea, [role=slider], [role=menu], [role=dialog]";

function mediaOf(src: PlayerSrc): { id: string; title: string } {
  const { episode } = src;
  const season = episode?.imdbSeason ?? episode?.season;
  const number = episode?.imdbEpisode ?? episode?.episode;
  const name = src.meta.name || src.title || "Pier";
  if (!episode) return { id: src.meta.id, title: name };
  return { id: `${src.meta.id}:${season}:${number}`, title: `${name} S${season} E${number}` };
}

/** Subling's own bar, at the top of a tile. In the player it has room beside it. */
const CARD_PX = 56;

/** In a tile of Multiview the bars have another size, and Subling is there because it was asked. */
export type SublingTile = {
  topBarPx: number;
  bottomBarPx: number;
  /** Tiles beside it that need a connection of the same provider. */
  otherStreams: number;
  /** A window is open over the tiles and has the keyboard. */
  locked: boolean;
};

type Props = {
  bridgeRef: RefObject<PlayerBridge | null>;
  src: PlayerSrc;
  showChrome: boolean;
  seekTo: (sec: number, precision?: PlayerSeekPrecision) => void;
  playPauseToggle: () => void;
  reload: () => void;
  child: boolean;
  together: boolean;
  /** Another question of the player is there. */
  questionOpen: boolean;
  tile?: SublingTile;
};

/**
 * Subling over the video: its line with translations, word look-ups, cards and lists. A
 * see-through frame that lets the pointer through to Harbor except over Subling's own parts.
 */
export function SublingLayer(props: Props) {
  const { bridgeRef, showChrome, tile } = props;
  const { settings, update } = useSettings();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const linkRef = useRef<SublingPlayerLink | null>(null);
  const propsRef = useRef(props);
  const overridesRef = useRef(settings.hotkeys);
  const keysFirstRef = useRef(settings.sublingKeysFirst);
  const offersMadeRef = useRef(settings.sublingOfferMade);
  const liveRef = useRef({ settings, update });
  const [live, setLive] = useState<LiveStatus | null>(null);
  const soundMatchRef = useRef({
    on: settings.sublingSoundMatch,
    autoSync: settings.subtitleAutoSync,
  });
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState(false);
  const openRef = useRef(false);
  const panelRef = useRef(false);
  const controlsInset = usePlayerControlsInset();

  // A card that closes gives the keyboard back.
  useEffect(() => {
    if (!open) window.focus();
  }, [open]);

  useLayoutEffect(() => {
    propsRef.current = props;
    overridesRef.current = settings.hotkeys;
    keysFirstRef.current = settings.sublingKeysFirst;
    offersMadeRef.current = settings.sublingOfferMade;
    liveRef.current = { settings, update };
    soundMatchRef.current = { on: settings.sublingSoundMatch, autoSync: settings.subtitleAutoSync };
  });

  // The frame's page looks for the host while it loads.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    installSublingHost();
    startSublingEngine();
    setReady(true);
  }, []);

  useEffect(() => {
    const bridge = bridgeRef.current;
    if (!bridge) return;
    const page = () => (frameRef.current?.contentWindow ?? null) as SublingWindow | null;
    const input = (): LinkInput => {
      const { src, seekTo, playPauseToggle, reload, child, together } = propsRef.current;
      const { settings: now, update: change } = liveRef.current;
      const { id, title } = mediaOf(src);
      return {
        bridge: bridgeRef.current ?? bridge,
        mediaId: id,
        title,
        source: { url: src.url, headers: src.headers },
        live: isLivePlaybackSrc(src),
        offersMade: offersMadeRef.current,
        otherStreams: propsRef.current.tile?.otherStreams,
        soundMatch: soundMatchRef.current.on,
        autoSync: soundMatchRef.current.autoSync,
        // To the start of a line, not to the picture a file happens to keep near it.
        seekTo: (sec) => seekTo(sec, "exact"),
        playPauseToggle,
        reload,
        met: (line) => metInVideo(src, line),
        read: (lang, srt) => void readInVideo(src, lang, srt),
        liveTv: {
          made: now.sublingLiveMade,
          delay: now.sublingLiveDelay,
          off: now.sublingLiveOff,
          child,
          together,
          replay: !!src.isReplay,
          language: channelLanguage(
            src.meta.description?.replace(/^Live channel:?\s*/, "") || src.subtitle || "",
            src.meta.name,
          ),
          setMade: (sublingLiveMade) => change({ sublingLiveMade }),
          setOff: (channel, off) =>
            change((s) => ({ sublingLiveOff: withOff(s.sublingLiveOff, channel, off) })),
        },
      };
    };
    const box = () => {
      const frame = frameRef.current;
      return { width: frame?.clientWidth ?? 0, height: frame?.clientHeight ?? 0 };
    };
    const onStatus = (status: OverlayStatus) => {
      setSublingLineShown(status.showing);
      setOpen(status.open);
      setPanel(status.panel);
      openRef.current = status.open;
      panelRef.current = status.panel;
    };
    const link = new SublingPlayerLink(
      page,
      input,
      box,
      onStatus,
      () => chromeRef.current(),
      setLive,
    );
    linkRef.current = link;
    const disconnect = connectPlayer(link);
    const withdraw = offerMade({
      can: () => link.canMake(),
      start: () => link.make(propsRef.current.src.meta.originalLanguage),
    });
    return () => {
      withdraw();
      disconnect();
      link.close();
      linkRef.current = null;
      setSublingLineShown(false);
      setLive(null);
    };
  }, [bridgeRef]);

  // Asked for with the tile's button: from the sound at once, unless the stream has its own lines.
  const isTile = !!tile;
  useEffect(() => {
    if (!isTile || !ready) return;
    const timer = setInterval(() => {
      if (linkRef.current?.startLive()) clearInterval(timer);
    }, 500);
    return () => clearInterval(timer);
  }, [isTile, ready]);

  // A step back closes the card before anything of Multiview.
  useEffect(() => {
    if (!isTile || !open) return;
    return pushBackHandler(
      () => linkRef.current?.pressKey(new KeyboardEvent("keydown", { key: "Escape" })) ?? false,
    );
  }, [isTile, open]);

  const inPage = props.src.pageDocked === true;
  const topBarPx = tile?.topBarPx ?? (inPage ? PAGE_TOP_PX : TOP_BAR_PX);
  const bottomBarPx = tile?.bottomBarPx;
  const chromeRef = useRef(() => {});
  useEffect(() => {
    chromeRef.current = () => {
      const height = frameRef.current?.clientHeight ?? 0;
      const bottom = bottomBarPx ?? Math.round(controlsInset * height);
      linkRef.current?.chrome(showChrome, topBarPx, bottom);
    };
    chromeRef.current();
  }, [showChrome, controlsInset, topBarPx, bottomBarPx]);

  // A finger has no place until it touches, so its taps are handed over one by one.
  const touchRef = useRef({
    frame: () => frameRef.current,
    hit: (x: number, y: number) => linkRef.current?.pointer(x, y, true) ?? false,
    take: setOver,
    stays: () => openRef.current || panelRef.current,
  });
  useEffect(() => touchOnPlayer(touchRef.current), []);

  // The pointer over Harbor: ask Subling whether something of its own is there.
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      // A button held down is a drag that has its owner already: the seek bar's, or Subling's line.
      if (event.pointerType === "touch" || event.buttons) return;
      const rect = frameRef.current?.getBoundingClientRect();
      if (!rect) return;
      const target = event.target instanceof Element ? event.target : null;
      const onControl = !!target?.closest(CONTROLS);
      const { clientX, clientY } = event;
      const hit = linkRef.current?.pointer(clientX - rect.left, clientY - rect.top, !onControl);
      setOver(!!hit && !onControl);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  // Subling's keys while Harbor has the keyboard, unless Harbor uses the key itself.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || isTypingTarget(event)) return;
      if (propsRef.current.tile?.locked) return;
      const overrides = overridesRef.current;
      if (findHotkeyMatch(event, overrides, "Player")) return;
      if (findHotkeyMatch(event, overrides, "Global")) return;
      linkRef.current?.pressKey(event);
    };
    // Before Harbor: Escape closes Subling's card, not the player, and Subling's line keys.
    const onFirst = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || isTypingTarget(event)) return;
      if (propsRef.current.tile?.locked) return;
      // A question of the player has the focus, and its own arrows and Enter.
      if (document.activeElement?.closest("[data-player-question]")) return;
      const link = linkRef.current;
      const closesCard = event.key === "Escape" && openRef.current;
      if (!closesCard && !(keysFirstRef.current && link?.wantsKey(event))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      link?.pressKey(event);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onFirst, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onFirst, true);
    };
  }, []);

  // And the other way round: inside the frame the pointer leaving Subling's parts, and keys it
  // does not use, go back to Harbor.
  const onLoad = () => {
    const page = frameRef.current?.contentWindow as (SublingWindow & typeof globalThis) | null;
    if (!page) return;
    touchInFrame(page, touchRef.current);
    page.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch" || event.buttons) return;
      setOver(linkRef.current?.pointer(event.clientX, event.clientY, true) ?? false);
    });
    page.document.documentElement.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "touch") setOver(false);
    });
    page.addEventListener("pointerup", () => {
      setTimeout(() => {
        // The keyboard is Harbor's again, unless a card or a text field uses it.
        const free = page.document.activeElement === page.document.body;
        if (free && !page.__slHarbor?.status().open) window.focus();
      }, 50);
    });
    page.addEventListener("keydown", (event) => {
      if (!event.isTrusted || event.defaultPrevented) return;
      const { key, code, shiftKey, altKey, ctrlKey, metaKey, repeat } = event;
      const init = { key, code, shiftKey, altKey, ctrlKey, metaKey, repeat };
      window.dispatchEvent(
        new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }),
      );
    });
  };

  if (!ready) return null;
  return (
    <>
      <iframe
        ref={frameRef}
        title="Subling"
        src="/subling/mac/overlay.html"
        allow="microphone; autoplay"
        onLoad={onLoad}
        // The page's own scheme: another one would paint the frame opaque.
        style={{ colorScheme: "light" }}
        className={`absolute inset-0 h-full w-full border-0 bg-transparent ${open || panel ? "z-[60]" : "z-[5]"} ${
          over || open ? "pointer-events-auto" : "pointer-events-none"
        }`}
      />
      {live && (showChrome || live.holding) && (
        <LiveSubsChip
          status={live}
          onBackToLive={() => linkRef.current?.backToLive()}
          onSwitch={(on) => linkRef.current?.switchLive(on)}
          top={tile && topBarPx + CARD_PX}
        />
      )}
      <PlayerQuestionCard
        channel={mediaOf(props.src).id}
        child={props.child}
        hidden={props.questionOpen}
        top={tile && topBarPx + 8}
      />
    </>
  );
}
