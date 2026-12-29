import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { setPlayerInPage, usePlayerSlot } from "@/lib/anime-source";
import { useView } from "@/lib/view";

type Movable = Element & { moveBefore?: (node: Node, child: Node | null) => void };

/**
 * Keeps one player alive in two places: over the app, or in the stage of a page. Only its box moves,
 * so the video goes on.
 */
export function PlayerPlace({ children }: { children: ReactNode }) {
  const { player, exitPlayer } = useView();
  const slot = usePlayerSlot();
  const home = useRef<HTMLDivElement>(null);
  const [host] = useState(() => Object.assign(document.createElement("div"), { className: "contents" }));
  const inPage = !!player?.pageDocked;

  useLayoutEffect(() => {
    const target = (inPage && slot) || home.current;
    if (!target) return;
    host.style.display = inPage && !slot ? "none" : "contents";
    if (host.parentElement === target) return;
    const video = host.querySelector("video");
    const ran = !!video && !video.paused;
    if (host.isConnected && (target as Movable).moveBefore) (target as Movable).moveBefore!(host, null);
    else target.appendChild(host);
    if (ran && video?.paused) void video.play().catch(() => {});
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("harbor:mpv-refresh-geom"));
  }, [host, slot, inPage]);

  useEffect(() => {
    setPlayerInPage(inPage);
    return () => setPlayerInPage(false);
  }, [inPage]);

  // The page that held it is gone.
  useEffect(() => {
    if (!inPage || slot) return;
    const timer = window.setTimeout(exitPlayer, 1200);
    return () => window.clearTimeout(timer);
  }, [inPage, slot, exitPlayer]);

  return (
    <>
      <div ref={home} className="contents" />
      {createPortal(children, host)}
    </>
  );
}
