import type { MatchEvent } from "./espn-types";
import type { Side } from "./match-extras";

/**
 * What a match is remembered by: its starts, goals, cards and the plays that turned it. Oldest
 * first. `atMs` is the real time the feed wrote it down, or null when the feed has no such time.
 */
export type MomentKind = "start" | "period" | "goal" | "score" | "yellow" | "red" | "big";
export type PeriodUnit = "half" | "quarter" | "period" | "inning";
export type MatchMoment = {
  id: string;
  kind: MomentKind;
  atMs: number | null;
  /** The match clock as published: "34'", "11:27". */
  time: string;
  text: string;
  side: Side | null;
  period: number;
  unit: PeriodUnit;
  /** Beyond the planned length, which says by itself that it was a draw. */
  extra: boolean;
  weight: number;
};

type Json = Record<string, any>;
type Teams = { homeId: string; awayId: string };

const rows = (value: unknown): Json[] =>
  Array.isArray(value) ? value.filter((row) => row && typeof row === "object") : [];
const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";

const SHAPE: Record<string, { unit: PeriodUnit; planned: number }> = {
  soccer: { unit: "half", planned: 2 },
  football: { unit: "quarter", planned: 4 },
  basketball: { unit: "quarter", planned: 4 },
  aussie: { unit: "quarter", planned: 4 },
  hockey: { unit: "period", planned: 3 },
  baseball: { unit: "inning", planned: 9 },
};
/** How much the win chance has to move for a play to count, and how many such plays are kept. */
const MIN_SWING = 0.04;
const MOST_SWINGS: Record<string, number> = { basketball: 8, football: 4, baseball: 3 };

export function parseMoments(data: Json, group: string, teams: Teams): MatchMoment[] {
  const base = SHAPE[group];
  if (!base) return [];
  // College basketball plays two halves, softball seven innings.
  const planned = Number(data.format?.regulation?.periods) || base.planned;
  const unit = base.unit === "quarter" && planned === 2 ? "half" : base.unit;
  const plays =
    group === "football"
      ? rows(data.drives?.previous).flatMap((drive) => rows(drive.plays))
      : rows(group === "soccer" ? data.keyEvents : data.plays);
  const swings = winSwings(data);
  const seen = new Set<string>();
  const seenPeriods = new Set<number>();
  const candidates: (MatchMoment & { swing: number })[] = [];
  const found: MatchMoment[] = [];

  for (const play of plays) {
    // Kicks after extra time are one long decision, not goals of the game.
    if (play.shootout === true) continue;
    const period = Number(play.period?.number) || 0;
    const id = text(play.id) || `${period}:${text(play.clock?.displayValue)}:${text(play.text)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const at = Date.parse(text(play.wallclock));
    const make = (kind: MomentKind, words: string, weight: number): MatchMoment => ({
      id: kind === "start" || kind === "period" ? `${kind}:${period}` : id,
      kind,
      atMs: Number.isFinite(at) ? at : null,
      time: text(play.clock?.displayValue),
      text: words,
      side: kind === "start" || kind === "period" ? null : sideOf(play, teams),
      period,
      unit,
      extra: period > planned,
      weight,
    });
    const type = text(play.type?.text).toLowerCase();
    if (period > 0 && !seenPeriods.has(period) && startsPeriod(group, type)) {
      seenPeriods.add(period);
      found.push(make(period === 1 ? "start" : "period", "", 0));
    }
    const kind = kindOf(group, type, play);
    const words = plainWords(play, group);
    const swing = swings.get(text(play.id)) ?? 0;
    if (kind) {
      if (words || kind === "goal")
        found.push(make(kind, words, WEIGHT[kind] + (kind === "score" ? swing * 100 : 0)));
    } else if (
      words &&
      swing >= MIN_SWING &&
      !/foul|free throw|timeout/i.test(`${type} ${words}`)
    ) {
      candidates.push({ ...make("big", words, swing * 100), swing });
    }
  }
  const big = candidates
    .sort((a, b) => b.swing - a.swing)
    .slice(0, MOST_SWINGS[group] ?? 0)
    .map(({ swing: _swing, ...moment }) => moment);
  return inOrder([...found, ...big]);
}

const WEIGHT: Record<MomentKind, number> = {
  start: 0,
  period: 0,
  goal: 40,
  score: 20,
  yellow: 1,
  red: 30,
  big: 15,
};

function startsPeriod(group: string, type: string): boolean {
  if (group === "soccer")
    return /^(kick-?off|start )/.test(type) && !type.includes("delay") && !type.includes("shoot");
  return !/^end|delay/.test(type);
}

function kindOf(group: string, type: string, play: Json): MomentKind | null {
  if (/disallow|cancel|overturn/.test(type)) return null;
  switch (group) {
    case "soccer":
      if (type.startsWith("goal kick")) return null;
      if (type.startsWith("goal") || type.includes("own goal") || type === "penalty - scored")
        return "goal";
      if (type.includes("red card")) return "red";
      if (type.includes("yellow card")) return "yellow";
      return type.startsWith("penalty") ? "big" : null;
    case "football":
      if (play.scoringPlay === true) return "score";
      return /intercept|fumble recovery \(opp|blocked/.test(type) ? "big" : null;
    case "baseball":
      return play.scoringPlay === true ? "score" : null;
    case "hockey":
    case "aussie":
      return type === "goal" ? "goal" : null;
    default:
      return null;
  }
}

function plainWords(play: Json, group: string): string {
  if (group === "soccer") {
    const type = text(play.type?.text);
    const short = text(play.shortText);
    // A name alone does not say whether it was saved or missed.
    if (/^penalty/i.test(type) && !/scored/i.test(type)) return text(play.text) || short || type;
    // "Ola Berg Goal - Header": what it was is said beside the name, in the person's language.
    const at = short.lastIndexOf(` ${type.split(" - ")[0]}`);
    return (at > 0 ? short.slice(0, at) : short) || text(play.text) || type;
  }
  // "(Shotgun) (No Huddle) J.Love ..." and the notes on injuries behind the play.
  return text(play.text)
    .replace(/^(\([^)]*\)\s*)+/, "")
    .replace(/\s*\*\*.*$/, "");
}

function sideOf(play: Json, teams: Teams): Side | null {
  const id = text(play.team?.id) || text(play.start?.team?.id);
  if (!id) return null;
  return id === teams.homeId ? "home" : id === teams.awayId ? "away" : null;
}

function winSwings(data: Json): Map<string, number> {
  const out = new Map<string, number>();
  let last: number | null = null;
  for (const point of rows(data.winprobability)) {
    const home = Number(point.homeWinPercentage);
    if (!Number.isFinite(home)) continue;
    if (last !== null) {
      const id = text(point.playId);
      out.set(id, Math.max(out.get(id) ?? 0, Math.abs(home - last)));
    }
    last = home;
  }
  return out;
}

/** By real time; one without a time stays right behind the one before it. */
function inOrder(moments: MatchMoment[]): MatchMoment[] {
  if (moments.some((one) => one.atMs === null)) return moments;
  return moments
    .map((one, index) => ({ one, index }))
    .sort((a, b) => a.one.atMs! - b.one.atMs! || a.index - b.index)
    .map(({ one }) => one);
}

/** For feeds that only publish the match clock: enough for a list, never for a place in a video. */
export function eventMoments(events: MatchEvent[], teams: Teams): MatchMoment[] {
  return events.flatMap((event, index) => {
    const kind =
      event.type === "goal"
        ? "goal"
        : event.type === "red_card"
          ? "red"
          : event.type === "yellow_card"
            ? "yellow"
            : null;
    const words = event.participantName || event.text;
    if (!kind || !words) return [];
    const team = text(event.teamId);
    return [
      {
        id: event.id || `event:${index}`,
        kind,
        atMs: null,
        time: event.time,
        text: words,
        side:
          team && team === teams.homeId ? "home" : team && team === teams.awayId ? "away" : null,
        period: 0,
        unit: "half",
        extra: false,
        weight: WEIGHT[kind],
      } satisfies MatchMoment,
    ];
  });
}

export const isStart = (moment: MatchMoment) => moment.kind === "start" || moment.kind === "period";

/** What may be seen while the score is covered: when play began, up to the planned end. */
export function coverMoments(moments: MatchMoment[]): MatchMoment[] {
  return moments.filter((one) => isStart(one) && !one.extra);
}

/** The ones that matter most, still oldest first. */
export function topMoments(moments: MatchMoment[], most: number): MatchMoment[] {
  const told = moments.filter((one) => !isStart(one));
  if (told.length <= most) return told;
  const kept = new Set(
    told
      .map((one, index) => ({ one, index }))
      .sort((a, b) => b.one.weight - a.one.weight || b.index - a.index)
      .slice(0, most)
      .map(({ one }) => one),
  );
  return told.filter((one) => kept.has(one));
}
