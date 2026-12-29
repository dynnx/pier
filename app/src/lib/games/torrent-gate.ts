import { invoke, isTauri } from "@tauri-apps/api/core";
import { childIsOpen } from "@/lib/child-open";
import { confirmAction } from "@/lib/confirm-action";
import { CHILD_CANT_DOWNLOAD } from "@/lib/debrid/stopped";
import type { SwarmPolicy } from "@/lib/generated/games-requests-ipc";
import { t } from "@/lib/i18n";
import {
  agreeToDownload,
  directAllowedFor,
  directPolicy,
  localTorrentsOff,
  neverWithoutDebrid,
} from "@/lib/torrent/direct-gate";
import { normalizeMagnet } from "./magnet";
import { SEEN_BY_OTHERS, THROUGH_DEBRID_ONLY, TORRENTS_OFF } from "./torrents";

/**
 * Game torrents follow the rules videos have (lib/torrent/direct-gate.ts). They are asked about
 * here, and told to Rust, which lets nothing into a swarm by itself (src-tauri/src/games/p2p_gate.rs).
 */

/** Why no game torrent may join a swarm now, in words that go through translation. */
export function gameTorrentBlocked(): string | null {
  if (localTorrentsOff()) return TORRENTS_OFF;
  if (!neverWithoutDebrid()) return null;
  return childIsOpen() ? CHILD_CANT_DOWNLOAD : THROUGH_DEBRID_ONLY;
}

/** The hash in a magnet link, "" when it holds none, null for anything else, such as a file. */
export function magnetHash(source: string): string | null {
  if (!/^magnet:/i.test(source.trim())) return null;
  const magnet = normalizeMagnet(source.trim());
  return (magnet && new URL(magnet).searchParams.get("xt")?.slice("urn:btih:".length)) || "";
}

export const hashMagnet = (hash: string): string => `magnet:?xt=urn:btih:${hash}`;

let sent = "";
let line: Promise<void> = Promise.resolve();

/** Tells Rust the rules as they are when its turn comes, so the last change always wins. */
export function syncGameTorrents(): Promise<void> {
  const turn = line.then(async () => {
    if (!isTauri()) return;
    const policy: SwarmPolicy = directPolicy();
    const text = JSON.stringify(policy);
    if (text === sent) return;
    sent = "";
    await invoke("games_set_torrent_policy", { policy });
    sent = text;
  });
  line = turn.catch(() => {});
  return turn;
}

const refuseWhenBlocked = () => {
  const reason = gameTorrentBlocked();
  if (reason) throw new Error(reason);
};

/**
 * Before a game torrent is reviewed, downloaded, resumed or shared. False when somebody was asked
 * and didn't say yes; throws with the reason when nobody may be asked. `begins` is for a torrent that
 * goes on from here: a service linked later doesn't stop it.
 */
export async function joinGameTorrent(
  hash: string,
  confirmLabel: string,
  begins: boolean,
): Promise<boolean> {
  // A download a grown-up said yes to goes on while a child's profile is open.
  if (localTorrentsOff() || !directAllowedFor(hash)) {
    refuseWhenBlocked();
    const yes = await confirmAction({
      title: t("Download without debrid"),
      message: t(SEEN_BY_OTHERS),
      confirmLabel: t(confirmLabel),
    });
    if (!yes) return false;
    refuseWhenBlocked();
    agreeToDownload(hash);
  } else if (begins || !directPolicy().open) agreeToDownload(hash);
  await syncGameTorrents();
  return true;
}
