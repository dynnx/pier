import { castStatus, castStop } from "@/lib/cast";
import {
  claimCastSession,
  releaseCastSession,
  withCastSession,
  type CastLease,
} from "@/lib/cast-ownership";
import type { CastSeen, CastSource } from "@/lib/cast-time";
import { harborServer } from "@/lib/server/info";
import type { CastMedia } from "@/lib/tv-cast/media";

/**
 * What the player's cast on a computer or in the browser version is doing, for the daily limit. The
 * player ends its cast when it closes; this is for when that failed, and for a browser tab that was
 * closed while Pier's server went on.
 */
let run: CastSeen | null = null;
let lost = false;
let word = 0;
/** Only for a cast that was taken up again; the player keeps its own. */
let mine: CastLease | null = null;

export function pageCastStarted(media: Omit<CastMedia, "url" | "key">, duration: number): void {
  lost = false;
  const about = { ...media, url: "", key: "" };
  run = { media: about, device: null, position: media.position, duration, playing: true, word };
}

export function pageCastHeard(change: { position?: number; playing: boolean }): void {
  if (!run) return;
  const { position = run.position, playing } = change;
  run = { ...run, position, playing, word: (word += 1) };
}

export function pageCastEnded(): void {
  releaseCastSession(mine);
  mine = null;
  run = null;
  lost = false;
}

/** The player is gone and its screen wasn't told to stop. */
export function pageCastLeft(): void {
  if (run) lost = true;
  run = null;
}

const running = (state: string) => state !== "IDLE" && state !== "UNREACHABLE";

async function rejoin(media: CastMedia): Promise<boolean> {
  if (lost) {
    await castStop();
    pageCastEnded();
    return false;
  }
  const status = await castStatus();
  if (run) return false;
  if (status?.player_state === "UNREACHABLE") throw new Error("unreachable");
  if (!status || !running(status.player_state)) return false;
  const lease = await claimCastSession("video", async () => {
    await castStop();
    if (run?.media === media) pageCastEnded();
  });
  mine = lease;
  run = {
    media,
    device: null,
    position: status.position_sec,
    duration: 0,
    playing: status.player_state !== "PAUSED",
    word: (word += 1),
  };
  const look = async () => {
    const now = await withCastSession(lease, castStatus).catch(() => undefined);
    if (run?.media !== media) return;
    if (now === null || now?.player_state === "IDLE") {
      pageCastEnded();
      return;
    }
    if (now && running(now.player_state)) {
      pageCastHeard({ position: now.position_sec, playing: now.player_state !== "PAUSED" });
    }
    setTimeout(() => void look(), 5000);
  };
  setTimeout(() => void look(), 5000);
  return true;
}

export const pageCastSource: CastSource = {
  // A computer hands the film over itself, so closing Pier ends it there. A server goes on.
  endsWithPier: () => !harborServer(),
  read: () => run,
  lost: () => lost,
  rejoin,
  stop: async () => {
    try {
      await castStop();
      pageCastEnded();
    } catch {
      pageCastLeft();
    }
  },
};
