import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  exitWindowFullscreen,
  getWindowFullscreen,
  subscribeFullscreen,
  toggleWindowFullscreen,
} from "@/lib/fullscreen-state";
import { SublingMusicPage, type PageLyrics } from "@/lib/music/subling-page";
import { installSublingHost } from "@/lib/subling/host";
import { openSublingPage } from "@/lib/subling/pages";
import { startSublingEngine } from "@/lib/subling/state";

/** Longer than this and Pier's own lyrics take over. */
const LOADS_WITHIN_MS = 9000;
const STRIP_STAYS_MS = 2200;
/** In full screen the strip only comes when the pointer is up there. */
const STRIP_REACH = 64;

/** Pier's typeface for a page in a frame, which does not inherit it. */
function lendType(to: Document): void {
  const faces: string[] = [];
  const collect = (rules: CSSRuleList, base: string) => {
    for (const rule of rules) {
      if (rule instanceof CSSFontFaceRule)
        faces.push(
          rule.cssText.replace(
            /url\((["']?)([^"')]+)\1\)/g,
            (_all, _quote, url: string) => `url("${new URL(url, base).href}")`,
          ),
        );
      else if ("cssRules" in rule) collect(rule.cssRules as CSSRuleList, base);
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      collect(sheet.cssRules, sheet.href ?? location.href);
    } catch {
      // A sheet from elsewhere can't be read.
    }
  }
  const style = to.createElement("style");
  const family = getComputedStyle(document.body).fontFamily;
  style.textContent = `${faces.join("\n")}\n:root{--sl-font:${family};--sl-title:${family}}`;
  to.head.append(style);
}

/** Subling's lyrics page, the one it opens in Spotify, over the whole window. */
export function SublingSong({
  lyrics,
  onClose,
  onStrip,
  onFail,
}: {
  lyrics: PageLyrics;
  onClose: () => void;
  onStrip: (shown: boolean) => void;
  onFail: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const act = useRef({ onClose, onStrip, onFail });
  act.current = { onClose, onStrip, onFail };
  const [page] = useState(
    () =>
      new SublingMusicPage({
        close: () => act.current.onClose(),
        home: () => {
          act.current.onClose();
          openSublingPage("home/home.html");
        },
        fullscreen: (on) => {
          if (on !== getWindowFullscreen()) void toggleWindowFullscreen();
        },
        isFullscreen: getWindowFullscreen,
      }),
  );
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    installSublingHost();
    startSublingEngine();
    const wasFull = getWindowFullscreen();
    page.open(() => frame.current?.contentWindow ?? null);
    setOpen(true);
    const slow = setTimeout(() => !page.ready && act.current.onFail(), LOADS_WITHIN_MS);
    const stop = subscribeFullscreen(() => {
      page.fullscreenChanged();
      act.current.onStrip(!getWindowFullscreen());
    });
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
      const on = event.target instanceof Element ? event.target : null;
      // A menu, a field or a window of Pier's over the page keeps its own keys.
      if (on?.closest('input, textarea, [contenteditable], [role="dialog"], [role="menu"]')) return;
      if (!page.press(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // Before the page behind reads Escape as "close": here it first closes a card or leaves full screen.
    window.addEventListener("keydown", keys, true);
    return () => {
      clearTimeout(slow);
      stop();
      clearTimeout(hide.current);
      window.removeEventListener("keydown", keys, true);
      page.close();
      if (!wasFull && getWindowFullscreen()) void exitWindowFullscreen();
    };
  }, [page]);

  useEffect(() => page.setLyrics(lyrics), [page, lyrics]);

  const loaded = () => {
    const view = frame.current?.contentWindow;
    if (!view) return;
    lendType(view.document);
    const show = (event: MouseEvent) => {
      if (!getWindowFullscreen() || event.clientY > STRIP_REACH) return;
      clearTimeout(hide.current);
      act.current.onStrip(true);
      hide.current = setTimeout(() => act.current.onStrip(!getWindowFullscreen()), STRIP_STAYS_MS);
    };
    view.addEventListener("mousemove", show, { passive: true });
    view.focus();
  };

  if (!open) return null;
  return (
    <iframe
      ref={frame}
      title="Subling"
      src="/subling-music/index.html"
      onLoad={loaded}
      className="studio-now-subling"
    />
  );
}
