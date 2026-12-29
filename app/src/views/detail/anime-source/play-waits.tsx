import { useEffect, useRef } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useBackSteps } from "@/lib/multiview/use-back-steps";
import { isEpisode, takePlay, usePlayWaits } from "@/lib/player/watch-place";
import { useView } from "@/lib/view";
import { AutoPlayTransition } from "@/views/play-picker/auto-play-transition";
import { PlayCover } from "./play-cover";
import { stageStyle } from "./stage-style";

/** Long enough for a slow connection; then the title is searched for without its page. */
const PATIENCE_MS = 12000;

/**
 * Play was pressed elsewhere and the page of the title is still being read: the loading picture is
 * there at once, over everything or where the video will be.
 */
export function PlayWaits({ meta, ready }: { meta: Meta; ready: boolean }) {
  const { pagePlay, openPicker, openPlayer, exitPlayback, episodesInPage } = useView();
  const waits = usePlayWaits(pagePlay?.n) && (pagePlay?.meta.id === meta.id || !!pagePlay);
  const giveUp = useRef(() => {});
  giveUp.current = () => {
    if (!pagePlay || !takePlay(pagePlay.n)) return;
    const { src, meta: of, episode, ...how } = pagePlay;
    // Asked again without saying where, it would only be sent back to this page.
    if (src) openPlayer(episodesInPage ? { ...src, pageDocked: false } : src);
    else
      openPicker(of, episode, {
        autoPlay: true,
        resume: how.resume,
        attempt: how.attempt,
        continuation: how.continuation,
        fullPlayer: true,
      });
  };
  // A page that turned out to have nothing to play from does not keep anybody waiting.
  useEffect(() => {
    if (!waits) return;
    const timer = window.setTimeout(() => giveUp.current(), ready ? 2500 : PATIENCE_MS);
    return () => window.clearTimeout(timer);
  }, [waits, pagePlay?.n, ready]);
  const leave = () => {
    if (pagePlay) takePlay(pagePlay.n);
    exitPlayback();
  };
  const boxed = !!episodesInPage && !!pagePlay && isEpisode(pagePlay.meta, pagePlay.episode);
  useBackSteps(waits && boxed, () => {
    leave();
    return true;
  });
  if (!waits || !pagePlay) return null;
  const waiting = (
    <AutoPlayTransition
      meta={pagePlay.meta}
      episode={pagePlay.episode}
      resolving={false}
      onCancel={leave}
    />
  );
  // The place of the video is there at once, so nothing jumps when the episodes come.
  if (boxed)
    return (
      <div data-play-waits="" className="studio-full-sources px-[var(--wait-x,0px)]">
        <div data-list-place="beside" className="anime-stage grid gap-x-7" style={stageStyle(0)}>
          <div
            className="relative w-full overflow-hidden rounded-lg bg-black"
            style={{ contain: "layout paint", aspectRatio: "var(--stage-shape)" }}
          >
            {waiting}
          </div>
        </div>
      </div>
    );
  return <PlayCover onLeave={leave}>{waiting}</PlayCover>;
}
