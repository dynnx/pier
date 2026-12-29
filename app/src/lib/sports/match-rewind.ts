import { buildCatchupUrl, detectCatchupType } from "@/lib/iptv/catchup";
import { liveChannelSource } from "@/lib/iptv/playback-source";
import { noteListed } from "@/lib/iptv/listed";
import type { IptvChannel } from "@/lib/iptv/types";
import type { FinishedRecording } from "@/lib/dvr/finished";
import type { PlayerSrc } from "@/lib/view";
import type { SportsGame } from "./espn-types";
import { createEventChannelMatcher } from "./event-match";
import { isStart, topMoments, type MatchMoment } from "./match-moments";
import { LEAD_SEC, type MatchVideo, type VideoClock } from "./match-video";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** From the kick-off to the end of a long one, with overtime. */
export const LONGEST_GAME_MS = 270 * MINUTE;
const LATEST_JOIN_MS = 150 * MINUTE;
/** A provider that says nothing about how long it keeps a programme gets this much. */
const DAYS_UNSAID = 2;
/** The feed and the archive of a channel need a while before something can be opened. */
export const TOO_FRESH_MS = 90_000;

/**
 * How far back a channel goes, or 0. Many addresses only look as if they could be wound back, and a
 * button that opens nothing is worse than none, so the playlist has to say it.
 */
export function rewindMs(channel: IptvChannel): number {
  const said = channel.attrs.catchup || channel.attrs["catchup-type"] || channel.catchupSource;
  if (!said || /^(0|no|none|off|false|disabled)$/i.test(said.trim())) return 0;
  if (!detectCatchupType(channel)) return 0;
  const days = Number(channel.attrs["catchup-days"]);
  if (channel.attrs["catchup-days"] && days === 0) return 0;
  return (days > 0 ? days : DAYS_UNSAID) * DAY;
}

export const canRewindTo = (channel: IptvChannel, ms: number, now = Date.now()): boolean =>
  now - ms < rewindMs(channel);

/** The second a channel really opens at. Some only know whole minutes. */
export function openedAt(channel: IptvChannel, ms: number): number {
  const minutes =
    detectCatchupType(channel) === "xtream" || /:[^}]*M/.test(channel.catchupSource ?? "");
  const unit = minutes ? MINUTE : 1000;
  return Math.floor(ms / unit) * unit;
}

/** The channel as it was at `fromMs`, up to the end of the game. */
export function replaySource(
  channel: IptvChannel,
  game: SportsGame,
  fromMs: number,
  words: { title: string; subtitle: string },
  extra: Partial<MatchVideo> = {},
  now = Date.now(),
): PlayerSrc | null {
  const startMs = openedAt(channel, fromMs);
  if (startMs >= now || !canRewindTo(channel, startMs, now)) return null;
  const last = game.startMs + LONGEST_GAME_MS;
  const endMs = Math.max(startMs + 10 * MINUTE, game.state === "post" ? Math.min(now, last) : last);
  const url = buildCatchupUrl(channel, startMs, endMs, now);
  if (!url) return null;
  noteListed(url);
  return {
    ...liveChannelSource(channel, words.subtitle, words.title),
    url,
    title: words.title,
    isReplay: true,
    match: { key: `catchup:${channel.id}`, startMs, endMs, game, channel, ...extra },
  };
}

/**
 * The channel a little before a moment. `lagMs` is how far the picture runs behind the feed, once
 * the person has set it.
 */
export function replayFrom(
  channel: IptvChannel,
  game: SportsGame,
  moment: MatchMoment,
  lagMs: number,
  words: { title: string; subtitle: string },
  now = Date.now(),
): PlayerSrc | null {
  if (moment.atMs === null) return null;
  const wanted = moment.atMs + lagMs - (isStart(moment) ? 0 : LEAD_SEC * 1000);
  const src = replaySource(channel, game, wanted, words, {}, now);
  if (!src) return null;
  const seekSec = (wanted - src.match!.startMs!) / 1000;
  return seekSec > 2 ? { ...src, match: { ...src.match!, seekSec } } : src;
}

/** The recordings that hold this game: both sides in the title, made while it was played. */
export function recordingsOf(game: SportsGame, list: readonly FinishedRecording[]) {
  const fits = createEventChannelMatcher(game);
  return list.filter((one) => {
    const from = Math.max(one.startedAtMs, game.startMs);
    const to = Math.min(one.startedAtMs + one.seconds * 1000, game.startMs + LONGEST_GAME_MS);
    if (to - from < 5 * MINUTE) return false;
    // One that begins this late is of the second game of the day between the two.
    if (one.startedAtMs > game.startMs + LATEST_JOIN_MS) return false;
    const found = fits(one.title);
    return found.both && !found.conflict;
  });
}

export function recordingSource(one: FinishedRecording, game?: SportsGame): PlayerSrc {
  return {
    meta: { id: `recording:${one.path}`, type: "movie", name: one.title },
    url: one.path,
    title: one.title,
    subtitle: one.channel,
    notWebReady: true,
    streamRef: { resolvedFilename: one.path.split(/[\\/]/).pop() },
    match: {
      key: `recording:${one.path}`,
      startMs: one.startedAtMs,
      endMs: one.startedAtMs + one.seconds * 1000,
      title: one.title,
      ...(game ? { game } : {}),
    },
  };
}

const MOST_STOPS = 10;

/** Whether there is more on the way to live than the kick-off. */
export const worthCatchingUp = (plan: MatchMoment[]): boolean => plan.some((one) => !isStart(one));

/** The way to live: the kick-off and what mattered most since, oldest first. */
export function tourPlan(moments: MatchMoment[], now = Date.now()): MatchMoment[] {
  const seen = moments.filter((one) => one.atMs !== null && one.atMs < now - TOO_FRESH_MS);
  const told = topMoments(
    seen.filter((one) => one.kind !== "yellow"),
    MOST_STOPS,
  );
  const start = seen.find((one) => one.kind === "start");
  return start ? [start, ...told] : told;
}

/**
 * The stop after this one, also when the plan has changed since. What happened in the `shownSec`
 * after it was on the screen already. Null: time to go live.
 */
export function nextStop(
  plan: MatchMoment[],
  current: Pick<MatchMoment, "id" | "atMs"> | null,
  shownSec = 0,
): MatchMoment | null {
  if (!current || current.atMs === null) return plan[0] ?? null;
  const from = current.atMs + shownSec * 1000;
  return plan.find((one) => one.id !== current.id && one.atMs! > from) ?? null;
}

/**
 * The seconds of the video a stop lasts. Before kick-off was set the stream can be more than a
 * minute behind the feed, so the piece is long enough to still hold the moment.
 */
export function clipOf(
  moment: Pick<MatchMoment, "atMs">,
  clock: VideoClock,
): { from: number; to: number } | null {
  if (moment.atMs === null || clock.zeroMs === null) return null;
  const at = (moment.atMs - clock.zeroMs) / 1000;
  return { from: at - LEAD_SEC, to: at + (clock.exact ? 15 : 75) };
}
