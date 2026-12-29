import { useEffect, useMemo, useState } from "react";
import { useFinishedRecordings, type FinishedRecording } from "@/lib/dvr/finished";
import { useT } from "@/lib/i18n";
import type { IptvChannel } from "@/lib/iptv/types";
import type { SportsGame, SportsMatchDetail } from "@/lib/sports/espn-types";
import { uncovered } from "@/lib/sports/hide-scores";
import { matchChannelsForGameAsync, type ChannelMatch } from "@/lib/sports/iptv-match";
import { eventMoments, isStart, topMoments, type MatchMoment } from "@/lib/sports/match-moments";
import {
  canRewindTo,
  recordingsOf,
  recordingSource,
  replayFrom,
  rewindMs,
  tourPlan,
  worthCatchingUp,
} from "@/lib/sports/match-rewind";
import { LEAD_SEC, savedSync, secondOf, videoClock, videoKey } from "@/lib/sports/match-video";
import { useView, type PlayerSrc } from "@/lib/view";
import { MomentMark } from "./moment-mark";
import { useMomentName, useMomentNote } from "./moment-names";
import { useMatchDetail } from "./use-match-detail";
import { useAttachments } from "./source-store";
import { fixtureLabelOf } from "./watch-flow";
import { useSportsChannelIndex } from "./watch-sources";
import "./moments.css";

const AT_FIRST = 6;

/** The channel of this game that can be wound back to its start. A guess is not good enough. */
function rewindable(matches: ChannelMatch[], game: SportsGame): IptvChannel | null {
  return (
    matches.find(
      (one) => (one.attached || one.tier === "exact") && canRewindTo(one.channel, game.startMs),
    )?.channel ?? null
  );
}

type SectionProps = {
  game: SportsGame;
  detail: SportsMatchDetail | null;
  /** What the sources above found; empty for a game that is over. */
  channels: ChannelMatch[];
};

/** The key moments of a game with a way to see them, or only as a list while it is on. */
export function MatchMomentsSection({ game, detail, channels }: SectionProps) {
  const real = uncovered(game);
  const state = detail?.state ?? real.state;
  if (state === "pre" || real.dateOnly || real.calledOff || !real.away.name) return null;
  return state === "post" ? (
    <FinishedGame game={game} detail={detail} />
  ) : (
    <Moments game={game} detail={detail} live channel={rewindable(channels, real)} />
  );
}

/** For a game that is over the sources are not on the page, so its channel is looked up here. */
function FinishedGame({ game, detail }: { game: SportsGame; detail: SportsMatchDetail | null }) {
  const real = uncovered(game);
  const index = useSportsChannelIndex();
  const attachments = useAttachments();
  const attachedIds = attachments.channels[real.league];
  const [channel, setChannel] = useState<IptvChannel | null>(null);
  const kept = useMemo(
    () => ({ ...index, channels: index.channels.filter((one) => rewindMs(one.channel) > 0) }),
    [index],
  );
  useEffect(() => {
    if (kept.channels.length === 0) return setChannel(null);
    const controller = new AbortController();
    matchChannelsForGameAsync(
      real,
      kept,
      { attachedIds: attachedIds ?? [], broadcastNames: real.broadcasts, limit: 8 },
      controller.signal,
    )
      .then((matches) => {
        if (!controller.signal.aborted) setChannel(rewindable(matches, real));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [real, kept, attachedIds]);
  return <Moments game={game} detail={detail} live={false} channel={channel} />;
}

function Moments({
  game,
  detail,
  live,
  channel,
}: {
  game: SportsGame;
  detail: SportsMatchDetail | null;
  live: boolean;
  channel: IptvChannel | null;
}) {
  const t = useT();
  const { openPlayer } = useView();
  const real = uncovered(game);
  const covered = game.scoreCovered === true;
  const recordings = useFinishedRecordings();
  const recording = useMemo(() => recordingsOf(real, recordings)[0] ?? null, [real, recordings]);
  const moments = useMemo(() => {
    if (!detail || covered) return [];
    if (detail.moments?.length) return detail.moments;
    return eventMoments(detail.events, { homeId: detail.home.id, awayId: detail.away.id });
  }, [detail, covered]);
  // Covered pages load nothing about the score. This only asks whether the feed follows this game
  // at all; none of it is shown, and nothing on the page depends on what happened.
  const unseen = useMatchDetail(real, covered && !!(channel || recording)).detail;
  const followed = (covered ? unseen : detail)?.moments ?? [];
  const plan = live && channel ? tourPlan(followed) : [];
  const catchable = covered ? plan.length > 0 : worthCatchingUp(plan);
  const told = moments.filter((one) => !isStart(one));

  const words = { title: fixtureLabelOf(real), subtitle: channel?.name ?? "" };
  const open = (moment: MatchMoment): PlayerSrc | null =>
    (recording && inRecording(recording, real, moment)) ||
    (channel && replayFrom(channel, real, moment, lagOf(channel, real), words));
  const start: MatchMoment = moments.find((one) => one.kind === "start") ?? {
    ...PLANNED_START,
    // Kick-off is minutes after the published time, never before it.
    atMs: real.startMs,
  };
  const fromStart = () => {
    if (recording && !inRecording(recording, real, start))
      return openPlayer({ ...recordingSource(recording, real), startFromZero: true });
    const src = open(start);
    if (src) openPlayer(src);
  };

  const catchUp = () => {
    if (!channel) return;
    for (const stop of plan) {
      const src = replayFrom(channel, real, stop, lagOf(channel, real), words);
      if (!src) continue;
      const tour = { id: stop.id, atMs: stop.atMs! };
      return openPlayer({ ...src, match: { ...src.match!, tour } });
    }
  };

  if (followed.length === 0 && told.length === 0) return null;
  if (!recording && !channel && (!live || told.length === 0)) return null;
  return (
    <section className="mm-section" aria-labelledby="mm-title">
      <div className="mm-head">
        <h2 id="mm-title">{t("Key moments")}</h2>
        {catchable && (
          <button
            type="button"
            className="sh-button"
            title={t("The key moments first, then live")}
            onClick={catchUp}
          >
            {t("Catch up")}
          </button>
        )}
        {(recording || channel) && (
          <button type="button" className="sh-button" onClick={fromStart}>
            {t("Watch from the start")}
          </button>
        )}
      </div>
      {told.length > 0 && <Line moments={moments} game={real} live={live} />}
      <Rows
        moments={told}
        game={real}
        canOpen={(one) => (recording || channel ? open(one) !== null : false)}
        onOpen={(one) => {
          const src = open(one);
          if (src) openPlayer(src);
        }}
      />
    </section>
  );
}

const PLANNED_START = {
  id: "start:1",
  kind: "start",
  time: "",
  text: "",
  side: null,
  period: 1,
  unit: "half",
  extra: false,
  weight: 0,
} as const;

/** How far the picture of this channel runs behind the feed, once the person has set it. */
function lagOf(channel: IptvChannel, game: SportsGame): number {
  const key = videoKey({ key: `catchup:${channel.id}`, startMs: 0, channel }, game);
  return savedSync(key)?.lagMs ?? 0;
}

function inRecording(one: FinishedRecording, game: SportsGame, moment: MatchMoment) {
  const src = recordingSource(one, game);
  const clock = videoClock(one.startedAtMs, savedSync(src.match!.key));
  const at = secondOf(moment, clock);
  if (at === null || at < 0 || at > one.seconds) return null;
  const from = Math.max(0, at - (isStart(moment) ? 0 : LEAD_SEC));
  return { ...src, startPositionMs: Math.round(from * 1000) };
}

/** The game as one line: home above it, away below. Only with real times. */
function Line({
  moments,
  game,
  live,
}: {
  moments: MatchMoment[];
  game: SportsGame;
  live: boolean;
}) {
  const timed = moments.filter((one) => one.atMs !== null);
  if (timed.length < 2) return null;
  const from = timed[0].atMs!;
  const last = timed[timed.length - 1].atMs!;
  const to = live ? Math.max(last, Date.now()) : last;
  if (to <= from) return null;
  return (
    <div className="mm-line" dir="ltr" aria-hidden>
      {timed.map((one) => (
        <span
          key={one.id}
          data-side={one.side ?? undefined}
          style={{ left: `${((one.atMs! - from) / (to - from)) * 100}%` }}
        >
          <MomentMark moment={one} game={game} />
        </span>
      ))}
    </div>
  );
}

function Rows({
  moments,
  game,
  canOpen,
  onOpen,
}: {
  moments: MatchMoment[];
  game: SportsGame;
  canOpen: (moment: MatchMoment) => boolean;
  onOpen: (moment: MatchMoment) => void;
}) {
  const t = useT();
  const name = useMomentName();
  const note = useMomentNote();
  const [all, setAll] = useState(false);
  if (moments.length === 0) return null;
  const shown = all ? moments : topMoments(moments, AT_FIRST);
  return (
    <>
      <ul className="mm-list">
        {shown.map((one) => {
          const inside = (
            <>
              <span>
                <MomentMark moment={one} game={game} />
              </span>
              <span>
                <strong>{name(one)}</strong>
                <small>{note(one)}</small>
              </span>
            </>
          );
          return (
            <li key={one.id}>
              {canOpen(one) ? (
                <button type="button" className="mm-row" onClick={() => onOpen(one)}>
                  {inside}
                </button>
              ) : (
                <div className="mm-row">{inside}</div>
              )}
            </li>
          );
        })}
      </ul>
      {moments.length > AT_FIRST && (
        <button type="button" className="sh-text-button" onClick={() => setAll(!all)}>
          {t(all ? "Show less" : "Show more")}
        </button>
      )}
    </>
  );
}
