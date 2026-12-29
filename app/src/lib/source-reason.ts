import type { SourceKind } from "@/lib/anime-source";
import { harborServer, serverCan } from "@/lib/server/info";
import type { Settings } from "@/lib/settings";
import { remoteStreamServerUrl } from "@/lib/stremio-server";
import { isPierWeb } from "@/lib/web/flag";

/** What puts it right: the switches for torrents, a debrid service, another provider, a folder. */
export type SourceFix = "torrents" | "never" | "debrid" | "providers" | "folders";
export type SourceReason = { words: string; fix?: SourceFix };

export const NEVER_WITHOUT =
  '"Never play without debrid" is on. Link a debrid service in Settings, or turn it off to play torrents without one.';

const NOT_REACHED = "Some of your providers didn't answer. Press Play to try again.";

type TorrentSettings = Pick<
  Settings,
  "torrentsDisabled" | "directTorrentStream" | "neverWithoutDebrid"
>;

/** Why torrents can't play on this device at all. With debrid they play whatever is switched off. */
export function torrentReason(settings: TorrentSettings, debrids: number): SourceReason | null {
  if (debrids > 0) return null;
  if (isPierWeb() || (harborServer() !== null && !serverCan("torrents")))
    return { words: "In a browser, torrents play only through a debrid service.", fix: "debrid" };
  if (
    settings.torrentsDisabled === true ||
    (settings.directTorrentStream === false && !remoteStreamServerUrl())
  )
    return { words: "Torrents are switched off in Settings.", fix: "torrents" };
  if (settings.neverWithoutDebrid === true) return { words: NEVER_WITHOUT, fix: "never" };
  return null;
}

const NO_PROVIDER: Record<SourceKind, string> = {
  all: "No provider to stream from yet.",
  local: "No provider to stream from yet.",
  torrents: "No provider for torrent streaming yet.",
  online: "No provider for online streaming yet.",
};
export const NOT_FOUND: Record<"episode" | "film", Record<SourceKind, string>> = {
  episode: {
    all: "None of your providers has this episode.",
    local: "None of your providers has this episode.",
    torrents: "None of your providers has this episode as a torrent.",
    online: "None of your providers streams this episode online.",
  },
  film: {
    all: "None of your providers has this film.",
    local: "None of your providers has this film.",
    torrents: "None of your providers has this film as a torrent.",
    online: "None of your providers streams this film online.",
  },
};

/**
 * Why a kind of source has nothing, and what to do about it. Null while it has something, or while
 * nobody knows yet. `found` counts what was found of each kind.
 */
export function streamReason({
  kind,
  film,
  settings,
  debrids,
  online,
  providers,
  done,
  unreached,
  found,
}: {
  kind: Exclude<SourceKind, "local">;
  film?: boolean;
  settings: TorrentSettings;
  debrids: number;
  online: boolean;
  /** How many of them give streams; null while the list is read. */
  providers: number | null;
  /** Everybody was asked and has answered. */
  done: boolean;
  /** Some of them could not be asked, so nobody knows what they have. */
  unreached?: boolean;
  /** `ready` are the torrents that already come as a link, which play whatever is switched off. */
  found: { torrents: number; online: number; ready?: number };
}): SourceReason | null {
  if (!online) return { words: "No internet right now. Only your own files play." };
  const ready = (found.ready ?? 0) > 0;
  const blocked = ready ? null : torrentReason(settings, debrids);
  // One of the providers may still have a ready link.
  if (kind === "torrents" && blocked && (done || !providers)) return blocked;
  if (providers === 0 && unreached) return { words: NOT_REACHED };
  if (providers === 0) return { words: NO_PROVIDER[kind], fix: "providers" };
  if (providers === null || !done) return null;
  if (kind === "all" ? found.online > 0 || (found.torrents > 0 && !blocked) : found[kind] > 0)
    return null;
  // Only torrents were found, and those may not play.
  if (kind === "all" && found.torrents > 0) return blocked;
  if (unreached) return { words: NOT_REACHED };
  return { words: NOT_FOUND[film ? "film" : "episode"][kind], fix: "providers" };
}
