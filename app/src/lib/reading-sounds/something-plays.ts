import { isAmbientVideo } from "@/lib/ambient-video";
import { getPlaybackStatus, subscribePlaybackStatus } from "@/lib/player/playback-clock";

const MEDIA_EVENTS = ["play", "playing", "pause", "ended", "volumechange", "emptied"];
/** Videos taken off the page and the device's own voices say nothing when they stop or start. */
const LOOK_MS = 700;

/** A video that can be heard, Pier's own player or a voice. Moving art without sound is none. */
export function somethingPlays(): boolean {
  const status = getPlaybackStatus();
  if (status === "playing" || status === "loading") return true;
  const speech = window.speechSynthesis;
  if (speech?.speaking && !speech.paused) return true;
  return [...document.querySelectorAll("video")].some(
    (video) =>
      !video.paused && !video.ended && !video.muted && video.volume > 0 && !isAmbientVideo(video),
  );
}

export function watchSomethingPlays(look: () => void): () => void {
  const off = subscribePlaybackStatus(look);
  for (const name of MEDIA_EVENTS) document.addEventListener(name, look, true);
  document.addEventListener("visibilitychange", look);
  const timer = setInterval(look, LOOK_MS);
  return () => {
    off();
    clearInterval(timer);
    for (const name of MEDIA_EVENTS) document.removeEventListener(name, look, true);
    document.removeEventListener("visibilitychange", look);
  };
}
