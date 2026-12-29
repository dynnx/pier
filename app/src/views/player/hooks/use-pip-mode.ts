import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { PlayerBridge } from "@/lib/player/bridge";
import { useSettings } from "@/lib/settings";
import { fullscreenAgain, fullscreenAside } from "@/lib/window-fullscreen-loan";
import { makeSafeTauriUnlisten } from "@/lib/tauri-unlisten";

const PLACE_KEY = "harbor.pip.place";

/** Where the small window was, on this computer. The native side checks it against the screens. */
function lastPlace(): unknown {
  try {
    return JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null");
  } catch {
    return null;
  }
}

async function leaveSmall(detached: boolean): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  if (detached) {
    await invoke("pip_window_exit");
    return;
  }
  const place = await invoke("window_pip_exit");
  try {
    if (place) localStorage.setItem(PLACE_KEY, JSON.stringify(place));
  } catch {}
}

export function usePipMode(params: {
  bridgeRef: RefObject<PlayerBridge | null>;
  setChromeHidden: (hidden: boolean) => void;
  /** Detached PiP hands the window back to the app, so the player stops owning it. */
  onDetach?: () => void;
  /** Leaving detached PiP makes the player the page again. */
  onReattach?: () => void;
  /** The picture's width through its height, 0 until it is known. */
  shape?: number;
}) {
  const { bridgeRef, setChromeHidden, onDetach, onReattach, shape = 0 } = params;
  const { settings } = useSettings();
  const onDetachRef = useRef(onDetach);
  onDetachRef.current = onDetach;
  const onReattachRef = useRef(onReattach);
  onReattachRef.current = onReattach;
  // Detached moves the live surface into its own window; resize shrinks Harbor itself.
  const detached = settings.pipBehavior === "native";
  const [pipMode, setPipMode] = useState(false);
  const nativeDetached = useRef(false);
  /** Pier's own window is the small one now, or on its way to it. */
  const windowSmall = useRef(false);
  const moving = useRef(false);
  const shapeSent = useRef(0);
  const setChromeHiddenRef = useRef(setChromeHidden);
  setChromeHiddenRef.current = setChromeHidden;

  useEffect(() => {
    const isTauri = "__TAURI__" in window || "__TAURI_INTERNALS__" in window;
    if (!isTauri) return;
    let unlistenEntered: (() => void) | null = null;
    let unlistenExited: (() => void) | null = null;
    let unlistenDetached: Array<() => void> = [];
    let cancelled = false;
    const kickLayout = () => {
      const fire = () => {
        try {
          window.dispatchEvent(new Event("resize"));
          window.dispatchEvent(new Event("harbor:mpv-refresh-geom"));
          void import("@tauri-apps/api/core").then(({ invoke }) =>
            invoke("hdr_overlay_sync").catch(() => {}),
          );
        } catch {}
      };
      requestAnimationFrame(fire);
      window.setTimeout(fire, 60);
      window.setTimeout(fire, 200);
      window.setTimeout(fire, 500);
      window.setTimeout(fire, 900);
    };
    void (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const onEntered = makeSafeTauriUnlisten(
        await listen("pip://entered", () => {
          windowSmall.current = true;
          setPipMode(true);
          setChromeHiddenRef.current(true);
          kickLayout();
        }),
      );
      const onExited = makeSafeTauriUnlisten(
        await listen("pip://exited", () => {
          windowSmall.current = false;
          setPipMode(false);
          setChromeHiddenRef.current(false);
          kickLayout();
        }),
      );
      // Detached keeps the Harbor window full size, so its chrome stays put and the
      // player closes back to whatever the viewer was on.
      const onDetachedEntered = makeSafeTauriUnlisten(
        await listen("pip://detached-entered", () => {
          nativeDetached.current = true;
          setPipMode(true);
          onDetachRef.current?.();
        }),
      );
      const onDetachedExited = makeSafeTauriUnlisten(
        await listen("pip://detached-exited", () => {
          nativeDetached.current = false;
          setPipMode(false);
          onReattachRef.current?.();
          kickLayout();
        }),
      );
      if (cancelled) {
        for (const off of [onEntered, onExited, onDetachedEntered, onDetachedExited]) {
          try {
            off();
          } catch {}
        }
        return;
      }
      unlistenEntered = onEntered;
      unlistenExited = onExited;
      unlistenDetached = [onDetachedEntered, onDetachedExited];
    })();
    return () => {
      cancelled = true;
      try {
        unlistenEntered?.();
      } catch {}
      try {
        unlistenExited?.();
      } catch {}
      for (const off of unlistenDetached) {
        try {
          off();
        } catch {}
      }
      unlistenDetached = [];
      unlistenEntered = null;
      unlistenExited = null;
      if (nativeDetached.current) {
        nativeDetached.current = false;
        void import("@tauri-apps/api/core")
          .then(({ invoke }) => invoke("pip_window_exit"))
          .catch(() => {});
      }
      // No player, no small window: it would stay above everything with a page in it.
      if (windowSmall.current) {
        windowSmall.current = false;
        void leaveSmall(false)
          .catch(() => {})
          .then(() => fullscreenAgain({ closing: true }));
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Before the picture is known the window has the usual shape, and the next episode can have another.
  useEffect(() => {
    if (!pipMode || nativeDetached.current || !(shape > 0)) return;
    if (shapeSent.current === shape) return;
    shapeSent.current = shape;
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("window_pip_shape", { shape }))
      .catch(() => {});
  }, [pipMode, shape]);

  const exitPip = useCallback(
    async ({ closing = false } = {}) => {
      if (!nativeDetached.current && !windowSmall.current) return;
      const wasDetached = nativeDetached.current;
      windowSmall.current = false;
      setPipMode(false);
      setChromeHidden(false);
      await leaveSmall(wasDetached).catch(() => {});
      if (wasDetached) return;
      // The player that closes is still there: whoever plays next decides about full screen.
      if (closing) void fullscreenAgain({ closing });
      else await fullscreenAgain();
    },
    [setChromeHidden],
  );

  const togglePipMode = useCallback(async () => {
    const isTauri = "__TAURI__" in window || "__TAURI_INTERNALS__" in window;
    if (!isTauri) {
      bridgeRef.current?.requestPiP();
      return;
    }
    // The window is still on its way: one press is one change.
    if (moving.current) return;
    moving.current = true;
    try {
      if (nativeDetached.current || windowSmall.current) {
        await exitPip();
        return;
      }
      const { invoke } = await import("@tauri-apps/api/core");
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      if (detached) {
        await invoke("pip_window_enter");
        return;
      }
      const wasFull = await fullscreenAside();
      windowSmall.current = true;
      shapeSent.current = shape;
      await invoke("window_pip_enter", {
        shape: shape > 0 ? shape : null,
        last: lastPlace(),
        wasFull,
      });
    } catch (e) {
      console.warn("[player] pip toggle failed, reverting", e);
      const half = windowSmall.current;
      windowSmall.current = false;
      setPipMode(false);
      setChromeHidden(false);
      if (half) await leaveSmall(false).catch(() => {});
      await fullscreenAgain();
      bridgeRef.current?.requestPiP();
    } finally {
      moving.current = false;
    }
  }, [setChromeHidden, detached, shape, exitPip]);

  return { pipMode, togglePipMode, exitPip };
}
