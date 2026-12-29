import { getMusicState } from "@/lib/music/player";

/** mpv tells the time a few times a second; between two ticks it is carried on by the wall clock. */
export function createFlowClock() {
  let told = NaN;
  let at = 0;
  return () => {
    const { currentTime, phase } = getMusicState();
    const now = performance.now();
    if (currentTime !== told || phase !== "playing") {
      told = currentTime;
      at = now;
    }
    return told + Math.min(1.5, (now - at) / 1000);
  };
}
