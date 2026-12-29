import type { RemoteSnapshot } from "@/lib/remote/protocol";

const WAIT_MS = 2_500;
const NEAR_SEC = 3;

/**
 * The 10 second buttons. The place comes back from the other device a moment later, so quick
 * presses count on from where the last one was going.
 */
export function seekSteps(): (
  playing: Pick<RemoteSnapshot, "positionSec" | "durationSec" | "mediaId" | "episode">,
  delta: number,
  now?: number,
) => number {
  let last: { target: number; at: number; title: string } | null = null;
  return ({ positionSec, durationSec, mediaId, episode }, delta, now = Date.now()) => {
    const title = JSON.stringify([mediaId, episode]);
    const going =
      last !== null &&
      last.title === title &&
      now - last.at < WAIT_MS &&
      Math.abs(positionSec - last.target) > NEAR_SEC;
    const from = going ? last!.target : positionSec;
    let target = Math.max(0, from + delta);
    if (going && durationSec > 0) target = Math.min(target, Math.max(from, durationSec - 1));
    last = { target, at: now, title };
    return target;
  };
}
