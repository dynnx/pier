import { MOST_WATCHED_MIN, channelPlayCount } from "@/lib/iptv/channel-stats";
import { promoteTopChannelsToFront, rowsForRegion } from "@/lib/iptv/top-networks";
import type { NetworkRow } from "@/lib/iptv/top-networks";
import type { IptvChannel } from "@/lib/iptv/types";

const UNCATEGORIZED = "Uncategorized";

export type BpGuideOrderArgs = {
  channels: IptvChannel[];
  favoriteIds: ReadonlySet<string>;
  /** How often each channel was watched. */
  plays?: ReadonlyMap<string, number>;
  pinnedOrder: string[];
  hiddenGroups: string[];
  region: string;
  promoteNetworks: boolean;
};

const likely = new WeakMap<IptvChannel[], { rows: NetworkRow[]; ids: ReadonlySet<string> }>();

// Finding the networks tries every pattern on every channel, and a star or a channel that was
// watched orders the guide again. In a list of 20,000 that held the remote up for seconds, so the
// few channels that can be a network at all are looked up once per list.
function likelyNetworks(channels: IptvChannel[], rows: NetworkRow[]): ReadonlySet<string> {
  const known = likely.get(channels);
  if (known?.rows === rows) return known.ids;
  const any = new RegExp(
    rows.flatMap((row) => row.networks.map((n) => `(?:${n.match.source})`)).join("|"),
    "i",
  );
  const ids = new Set<string>();
  for (const ch of channels) if (any.test(`${ch.name} ${ch.group ?? ""}`)) ids.add(ch.id);
  likely.set(channels, { rows, ids });
  return ids;
}

// Bands 2 to 5 are the desktop pipeline (applyUserChannelOrder plus the guide's
// promoteTopChannelsToFront gate) reproduced without its React plumbing. Band 1
// is the only addition.
//
// Favourites are emitted in their existing relative order, never in star order.
// Star order reshuffles the top of the guide every time the user stars
// something, which on a D-pad means the row under the cursor changes identity
// mid press.
export function bpGuideOrder(args: BpGuideOrderArgs): IptvChannel[] {
  const { channels, favoriteIds, plays, pinnedOrder, hiddenGroups, region, promoteNetworks } = args;
  if (channels.length === 0) return channels;

  const out: IptvChannel[] = [];
  const taken = new Set<string>();
  const push = (ch: IptvChannel) => {
    if (taken.has(ch.id)) return;
    taken.add(ch.id);
    out.push(ch);
  };

  if (favoriteIds.size > 0) {
    for (const ch of channels) if (favoriteIds.has(ch.id)) push(ch);
  }

  if (pinnedOrder.length > 0) {
    const byId = new Map(channels.map((ch) => [ch.id, ch] as const));
    for (const id of pinnedOrder) {
      const ch = byId.get(id);
      if (ch) push(ch);
    }
  }

  const watched: Array<{ ch: IptvChannel; n: number; i: number }> = [];
  channels.forEach((ch, i) => {
    if (taken.has(ch.id)) return;
    const n = plays ? (plays.get(ch.id) ?? 0) : channelPlayCount(ch.id);
    if (n >= MOST_WATCHED_MIN) watched.push({ ch, n, i });
  });
  watched.sort((a, b) => b.n - a.n || a.i - b.i);
  for (const w of watched) push(w.ch);

  const rest = channels.filter((ch) => !taken.has(ch.id));
  const rows = promoteNetworks ? rowsForRegion(region) : [];
  // promoteTopChannelsToFront returns the resolved networks followed by the
  // untouched remainder, so one pass emits band 4 and band 5 together.
  if (rows.length > 0) {
    const networks = likelyNetworks(channels, rows);
    const candidates = rest.filter((ch) => networks.has(ch.id));
    for (const ch of promoteTopChannelsToFront(rest, rows, candidates)) push(ch);
  } else {
    for (const ch of rest) push(ch);
  }

  if (hiddenGroups.length === 0) return out;
  const hidden = new Set(hiddenGroups);
  return out.filter((ch) => !hidden.has(ch.group ?? UNCATEGORIZED));
}
