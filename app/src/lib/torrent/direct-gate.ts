import { childIsOpen } from "@/lib/child-open";
import { harborServer, serverCan } from "@/lib/server/info";
import { isPierWeb } from "@/lib/web/flag";
import {
  readActiveSettingsRaw,
  readActiveSource,
  readSettingsSecrets,
} from "@/lib/settings/profile-store";
import { setItemWithRecovery } from "@/lib/storage-recovery";

/**
 * Other people in a torrent see the internet address of whoever joins it. With a debrid account
 * linked nothing joins one (the engine on this device or a streaming server) unless somebody
 * pressed "Play without debrid" for that one video. Saved answers from before don't count then.
 */

/** A torrent was stopped because it may only play through debrid, and no service is linked. */
export const DEBRID_ONLY = "debrid-only";

const DEBRID_KEYS = ["rdKey", "tbKey", "adKey", "pmKey", "dlKey"] as const;

type Saved = Partial<Record<(typeof DEBRID_KEYS)[number], unknown>> & {
  neverWithoutDebrid?: boolean;
  torrentsDisabled?: boolean;
  directTorrentStream?: boolean;
  torrentYes?: boolean;
  p2pAutoConsent?: boolean;
  streamMode?: string;
};

function saved(): Saved {
  try {
    return (JSON.parse(readActiveSettingsRaw() ?? "{}") as Saved | null) ?? {};
  } catch {
    return {};
  }
}

const filled = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";

export function debridLinked(): boolean {
  const settings = saved();
  if (DEBRID_KEYS.some((key) => filled(settings[key]))) return true;
  try {
    const { profileId, linked } = readActiveSource();
    const secrets = readSettingsSecrets(profileId, linked) as Record<string, unknown>;
    return DEBRID_KEYS.some((key) => filled(secrets[key]));
  } catch {
    return false;
  }
}

type TorrentSettings = {
  torrentsDisabled?: boolean;
  directTorrentStream?: boolean;
  torrentYes?: boolean;
  p2pAutoConsent?: boolean;
  streamMode?: string;
};

/**
 * A grown-up said yes, for good, in the settings in use. `p2pAutoConsent` and "P2P only" don't
 * count: before children stopped being asked, a child could have chosen either.
 */
export function directAgreedInSettings(): boolean {
  const settings = saved();
  return settings.torrentYes === true && !torrentsOff(settings);
}

/** A child is never asked, so without debrid only a grown-up's yes from the settings counts. */
export function childNeedsGrownUp(): boolean {
  return childIsOpen() && !debridLinked() && !directAgreedInSettings();
}

function switchedOff(): boolean {
  // A browser can't join a torrent swarm, so Pier in a browser plays through debrid only.
  return isPierWeb() || saved().neverWithoutDebrid === true;
}

/**
 * The "Never play without debrid" switch. For a child it is always on, unless no debrid is linked
 * and a grown-up agreed to torrents in the settings.
 */
export function neverWithoutDebrid(): boolean {
  return switchedOff() || (childIsOpen() && (debridLinked() || !directAgreedInSettings()));
}

export function needsDirectYes(): boolean {
  return neverWithoutDebrid() || debridLinked();
}

export function videoKey(
  meta: { id: string },
  episode?: { season?: number | null; episode?: number | null } | null,
): string {
  return `${meta.id}|${episode?.season ?? ""}|${episode?.episode ?? ""}`;
}

// Kept in memory only: the next video, and the next start of Pier, ask debrid first again.
let yes: { video: string; hash: string } | null = null;

const clean = (hash: string): string => hash.trim().toLowerCase();

/** "Play without debrid" was pressed for this video and this torrent. */
export function agreeToDirect(video: string, hash: string): void {
  yes = { video, hash: clean(hash) };
}

/** A video is starting. The yes given for another one ends here. */
export function noteVideo(video: string): void {
  if (yes && yes.video !== video) yes = null;
}

// Downloads said yes to, and those that began when no yes was needed. Kept apart from the one video's yes, so watching something else
// doesn't stop a download, and also in memory only.
const downloads = new Set<string>();

/** "Download without debrid" was agreed to for this torrent. */
export function agreeToDownload(hash: string): void {
  downloads.add(clean(hash));
}

/**
 * Torrents are switched off in the settings, or by whoever runs Pier Server. Then nothing joins one,
 * a saved streaming server included. Debrid plays on.
 */
export function torrentsStopped(): boolean {
  return saved().torrentsDisabled === true || (harborServer() !== null && !serverCan("torrents"));
}

/** Nothing may join the swarm of a torrent this says no to. */
export function directAllowedFor(hash: string | null | undefined): boolean {
  if (switchedOff() || torrentsStopped()) return false;
  if (!debridLinked() && !childNeedsGrownUp()) return true;
  if (!hash) return false;
  // A download a grown-up said yes to goes on while a child watches something else.
  return downloads.has(clean(hash)) || (yes?.hash === clean(hash) && !childIsOpen());
}

/** What directAllowedFor says about downloads, for a part of Pier that can't ask it each time. */
export function directPolicy(): { open: boolean; agreed: string[] } {
  if (switchedOff() || localTorrentsOff()) return { open: false, agreed: [] };
  return { open: !debridLinked() && !childNeedsGrownUp(), agreed: [...downloads] };
}

/** Nothing said yes to before counts any more. */
export function forgetDirectYes(): void {
  yes = null;
  downloads.clear();
}

/** Switched off altogether, or without debrid. */
export const torrentsOff = (settings: TorrentSettings): boolean =>
  settings.torrentsDisabled === true || settings.directTorrentStream === false;

/** Pier's own engine may not play or download torrents. A saved streaming server still may. */
export const localTorrentsOff = (): boolean => torrentsStopped() || torrentsOff(saved());

/** Takes the yes out of everybody's settings on this device. A child decides nothing for others. */
export function forgetYesOnDevice(): void {
  if (childIsOpen()) return;
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "");
  for (const key of keys.filter((one) => one.startsWith("harbor.settings"))) {
    try {
      const held = JSON.parse(localStorage.getItem(key) ?? "null") as TorrentSettings | null;
      if (held?.torrentYes !== true && held?.p2pAutoConsent !== true && held?.streamMode !== "p2p")
        continue;
      setItemWithRecovery(key, JSON.stringify(withoutYes(held)));
    } catch {
      // Not settings, or damaged: nothing in it counts as a yes.
    }
  }
}

/**
 * The same settings without a yes to torrents. `own` is what this device has, which stays, also the
 * answer only older versions of Pier read.
 */
export function withoutYes<S extends object>(settings: S, own?: TorrentSettings | null): S {
  const { torrentYes, p2pAutoConsent, streamMode } = settings as TorrentSettings;
  const yes = own?.torrentYes === true && !torrentsOff(own);
  const older = own?.p2pAutoConsent === true;
  return {
    ...settings,
    ...(yes || torrentYes !== undefined ? { torrentYes: yes } : {}),
    ...(older || p2pAutoConsent !== undefined ? { p2pAutoConsent: older } : {}),
    ...(streamMode === "p2p" && own?.streamMode !== "p2p" ? { streamMode: "both" } : {}),
  };
}

/**
 * Whoever switches torrents off takes back the yes to them too, so the next torrent after they are
 * switched on again is asked about, in every profile on this device.
 */
export function withYesTakenBack<P extends TorrentSettings>(patch: P, now: TorrentSettings): P {
  if (!torrentsOff(patch)) return patch;
  forgetDirectYes();
  forgetYesOnDevice();
  return withoutYes({
    torrentYes: true,
    p2pAutoConsent: true,
    ...patch,
    streamMode: patch.streamMode ?? now.streamMode,
  });
}

export const __resetDirectYesForTest = forgetDirectYes;
