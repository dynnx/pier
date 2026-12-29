import type { Meta } from "@/lib/cinemeta";
import type { EpgIndex, EpgProgram, IptvChannel } from "@/lib/iptv/types";
import { slotsBetween, type OwnChannel, type OwnItem, type Slot } from "./schedule";

// The person's own channels in the shape the guide has for every other channel.

const SCHEME = "pier-channel:";
const HOUR = 3_600_000;
/** The guide can be turned to other days, and its search looks four days ahead. */
const BEFORE = 24 * HOUR;
const AHEAD = 8 * 24 * HOUR;

export const isOwnChannel = (channel: Pick<IptvChannel, "id">): boolean =>
  channel.id.startsWith(SCHEME);
export const ownChannelId = (channel: Pick<IptvChannel, "url">): string =>
  channel.url.slice(SCHEME.length);

export const toGuideChannel = (channel: OwnChannel, group: string): IptvChannel => ({
  id: SCHEME + channel.id,
  tvgId: null,
  name: channel.name,
  logo: null,
  group,
  url: SCHEME + channel.id,
  catchupSource: null,
  durationSec: null,
  attrs: {},
});

export const posterOf = (item: OwnItem): string | undefined =>
  item.p ??
  (/^tt\d+$/.test(item.i) ? `https://images.metahub.space/poster/medium/${item.i}/img` : undefined);

export const metaOf = (item: OwnItem): Meta => ({
  id: item.i,
  type: item.t,
  name: item.n,
  poster: posterOf(item),
});

export const episodeLabel = (slot: Pick<Slot, "season" | "episode">): string =>
  slot.season === undefined ? "" : `S${slot.season} E${slot.episode}`;

export const slotTitle = (slot: Slot): string =>
  [slot.item.n, episodeLabel(slot)].filter(Boolean).join(" · ");

const toProgram = (channel: OwnChannel, slot: Slot): EpgProgram => ({
  channelTvgId: SCHEME + channel.id,
  title: slotTitle(slot),
  description: null,
  startMs: slot.start,
  endMs: slot.end,
  category: null,
  iconUrl: posterOf(slot.item) ?? null,
});

/** The guide with the programmes of the own channels, also when there is no other guide. */
export function withOwnChannels(
  epg: EpgIndex | null,
  channels: OwnChannel[],
  now: number,
): EpgIndex | null {
  if (channels.length === 0) return epg;
  const byChannel = new Map(epg?.byChannel);
  for (const channel of channels)
    byChannel.set(
      SCHEME + channel.id,
      slotsBetween(channel, now - BEFORE, now + AHEAD).map((slot) => toProgram(channel, slot)),
    );
  return { ...epg, byChannel, fetchedAt: epg?.fetchedAt ?? now };
}
