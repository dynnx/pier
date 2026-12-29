import { CALENDAR_SOURCE } from "@/lib/sports/calendar-sports";
import { getLeagueLabel, sortGames, type SportsGame } from "@/lib/sports/espn";
import { involvesTeam, type FavouriteTeam } from "@/lib/sports/favourites";
import { dayTimeline, isLiveNow } from "@/lib/sports/front-page";
import { uncovered } from "@/lib/sports/hide-scores";
import { showsHomeRow, type SportsHomeRow } from "@/lib/sports/home-rows";
import type { HotEvent } from "@/lib/sports/hot-events";
import { gameKey } from "@/lib/sports/hub-cache";
import { hubLeague } from "@/lib/sports/hub-data";
import { comingUp, isUnderWay, localDay, pickBigPicture } from "@/lib/sports/sports-page";
import { daysBetween, gameSpan, oneCard } from "@/lib/sports/today-page";
import { isEsports, leagueName } from "@/views/sports/today/names";
import type { BpSportsRowModel, BpSportsWeek } from "./bp-sports-types";

export type BpSportsT = (key: string, vars?: Record<string, string | number>) => string;

const HOT_REASONS = new Set([
  "Championship stage",
  "Numbered UFC event",
  "Grand Prix weekend",
  "Fight night",
  "Your team",
  "Live now",
]);

const reasonKey = (reason: string): string =>
  HOT_REASONS.has(reason) ? reason : "From your sports";

const reasonLabel = (reason: string, t: BpSportsT): string => {
  if (reason === "Championship stage") return t("Championship stage");
  if (reason === "Numbered UFC event") return t("Numbered UFC event");
  if (reason === "Grand Prix weekend") return t("Grand Prix weekend");
  if (reason === "Fight night") return t("Fight night");
  if (reason === "Your team") return t("Your team");
  if (reason === "Live now") return t("Live now");
  return t("From your sports");
};

export function bpSportsLeagueRows(games: SportsGame[], prefix: string): BpSportsRowModel[] {
  const byLeague = new Map<string, SportsGame[]>();
  for (const game of games) {
    const held = byLeague.get(game.league);
    if (held) held.push(game);
    else byLeague.set(game.league, [game]);
  }
  return [...byLeague.entries()]
    .map(([tag, list]) => {
      const def = hubLeague(tag);
      return {
        key: `${prefix}:${tag}`,
        title: def ? getLeagueLabel(def) : tag,
        games: sortGames(list),
        live: list.some((game) => game.state === "in"),
      };
    })
    .sort(
      (a, b) =>
        Number(b.live) - Number(a.live) ||
        b.games.length - a.games.length ||
        a.title.localeCompare(b.title),
    )
    .map(({ key, title, games: rowGames }) => ({ key, title, games: rowGames }));
}

/** How far ahead the second view of the schedule looks. */
export const WEEKS_AHEAD = 4;
/** A result older than this is no news any more. */
const RECENT = 2 * 86_400_000;
const MISSED = 6;

export type BpSportsForYouInput = {
  t: BpSportsT;
  /** Every game of the chosen sports, esports matches included: today's and what comes after. */
  games: SportsGame[];
  coming: SportsGame[];
  fights: SportsGame[];
  pitchGame: SportsGame | null;
  teams: readonly FavouriteTeam[];
  /** A followed team, driver or esports team takes part. */
  mine?: (game: SportsGame) => boolean;
  now: number;
  group: string;
  /** Still loading, so an empty day is not known to be empty. */
  busy: boolean;
  /** Nobody chose a sport yet. */
  asks?: boolean;
  /** One of the chosen sports has teams to follow. */
  teamSport?: boolean;
  /** Only games of followed teams are asked for. */
  onlyMine?: boolean;
  /** Rows switched off in "Make it yours". */
  hidden?: readonly string[];
};

export type BpSportsFront = {
  /** The one game on top. */
  lead: SportsGame | undefined;
  /** Nothing is on today. */
  quiet: boolean;
  rows: BpSportsRowModel[];
};

/** The next weeks, a line for each sport, in the order of their first date. */
function weekRows(games: SportsGame[], now: number, t: BpSportsT): BpSportsWeek[] {
  const first = localDay(now);
  const rows = new Map<string, SportsGame[]>();
  const inTime = [...games].sort(
    (a, b) => gameSpan(a).start.localeCompare(gameSpan(b).start) || a.startMs - b.startMs,
  );
  for (const game of inTime) {
    const { start, end } = gameSpan(game);
    if (end < first || daysBetween(first, start) >= WEEKS_AHEAD * 7) continue;
    const title = leagueName(game, t);
    const held = rows.get(title);
    if (held) held.push(game);
    else rows.set(title, [game]);
  }
  return [...rows].map(([title, list]) => ({ title, games: list }));
}

/**
 * The Sports front page in the order of views/sports/today. What is on top or in a row about today is not
 * in a later row about games to come.
 */
export function bpSportsFront(input: BpSportsForYouInput): BpSportsFront {
  const { t, teams, now, group, onlyMine = false } = input;
  const shows = (row: SportsHomeRow) => showsHomeRow(input.hidden ?? [], row);
  const own = (game: SportsGame) => teams.some((team) => involvesTeam(game, team));
  const mine = input.mine ?? own;
  const games = oneCard([
    ...new Map(input.games.map((game) => [gameKey(game), game] as const)).values(),
  ]);
  const day = dayTimeline(games, teams, now);
  const playing = games.filter(isLiveNow);
  const under = games.filter((game) => isUnderWay(game, now));
  // Whoever is followed leads; otherwise races and games come before the esports feed.
  const lead =
    pickBigPicture(playing.filter(mine), teams, now) ??
    pickBigPicture(
      playing.filter((game) => !isEsports(game)),
      teams,
      now,
    ) ??
    playing[0] ??
    pickBigPicture(games, teams, now) ??
    day.anytime[0];
  const quiet = !day.now.length && !day.later.length && !day.anytime.length;
  const listed = new Set(lead ? [gameKey(lead)] : []);
  const unlisted = (list: SportsGame[]) =>
    list.filter((game) => {
      const key = gameKey(game);
      return !listed.has(key) && !!listed.add(key);
    });
  const today = localDay(now);
  const ahead = (list: SportsGame[]) =>
    list.filter(
      (game) =>
        game.startMs > now &&
        (!shows("schedule") || (game.dateOnly ?? localDay(game.startMs)) !== today),
    );
  const mineFirst = (list: SportsGame[]) => [
    ...list.filter(mine),
    ...list.filter((game) => !mine(game)),
  ];
  const on = shows("live") ? unlisted([...mineFirst(playing), ...mineFirst(under)]) : [];
  const still = games.filter(
    (game) =>
      game.state === "pre" &&
      // Without a start time an event counts for its whole day.
      (game.startMs > now || isUnderWay(game, now) || day.anytime.includes(game)),
  );
  // One for each sport, so a sport with many events does not push out the others.
  const each = [
    ...new Map(
      [...still]
        .sort((a, b) => b.startMs - a.startMs)
        .filter((game) => !listed.has(gameKey(game)))
        .map((game) => [game.league, game] as const),
    ).values(),
  ].sort((a, b) => gameSpan(a).start.localeCompare(gameSpan(b).start) || a.startMs - b.startMs);
  const next = !on.length && each.length > 1 ? unlisted(each) : [];
  const rest = shows("schedule")
    ? unlisted([...day.now, ...day.later].filter((game) => !isLiveNow(game)))
    : [];
  const weeks = shows("schedule") ? weekRows(still, now, t) : [];
  const ownNext = shows("teams")
    ? sortGames(ahead(games).filter((game) => game.state === "pre" && own(game)))
    : [];
  const fighting =
    !onlyMine && shows("fights") && (group === "all" || group === "combat" || group === "boxing");
  const esports =
    group === "all" && shows("esports") ? games.filter((game) => isEsports(game)) : [];
  const has = (kind: BpSportsRowModel["kind"], show: boolean) => (show ? kind : undefined);
  const shownTeams = teams.filter((team) => group === "all" || team.group === group);
  const missed = games
    .map(uncovered)
    .filter(
      (game) =>
        game.state === "post" &&
        !game.calledOff &&
        game.source !== CALENDAR_SOURCE &&
        now - game.startMs < RECENT,
    )
    .sort((a, b) => Number(mine(b)) - Number(mine(a)) || b.startMs - a.startMs)
    .slice(0, MISSED);
  const rows: BpSportsRowModel[] = [
    { key: "ask", title: t("What do you follow?"), games: [], kind: has("ask", !!input.asks) },
    {
      key: "live",
      title: t(playing.length > 1 || !lead || !isLiveNow(lead) ? "Also on now" : "On today"),
      games: on,
    },
    { key: "next", title: t(input.asks ? "Coming up" : "Next in your sports"), games: next },
    {
      key: "later",
      title: t("Schedule"),
      games: rest,
      finished: [...day.earlier].reverse(),
      weeks,
      kind: has("day", shows("schedule") && rest.length + day.earlier.length + weeks.length > 0),
    },
    {
      key: "team-cards",
      title: t("Your teams"),
      games: [],
      teams: shownTeams,
      kind: has("teams", shows("teamCards") && shownTeams.length > 0),
    },
    { key: "your-teams", title: t("Coming up for your teams"), games: unlisted(ownNext) },
    {
      key: "coming",
      title: t("Coming up"),
      games: shows("coming")
        ? comingUp(ahead(input.coming).filter((game) => !listed.has(gameKey(game))))
        : [],
    },
    {
      key: "follow",
      title: t("Follow a team"),
      games: [],
      kind: has("follow", shows("teamCards") && !teams.length && input.teamSport !== false),
    },
    { key: "fights", title: t("Fight nights"), games: fighting ? input.fights : [] },
    {
      key: "pitch",
      title: t("On the pitch"),
      description: t("The shape of the game. Explore the announced lineup."),
      games: input.pitchGame && shows("spotlight") ? [input.pitchGame] : [],
    },
    {
      key: "esports",
      title: t("Esports"),
      games: sortGames(unlisted(esports.filter((game) => game.state !== "post"))),
    },
    { key: "title", title: t("Title race"), games: [], kind: "title" },
    {
      key: "missed",
      title: t("While you were away"),
      games: missed,
      kind: has("missed", missed.length > 0),
    },
    {
      key: "rounds",
      title: t("Next rounds"),
      games: [],
      kind: has("rounds", group === "motorsport"),
    },
    { key: "who", title: t("Who you follow"), games: [], kind: "who" },
    {
      key: "explore",
      title: t("Explore sports"),
      games: [],
      kind: has("explore", quiet && !input.busy),
    },
  ];
  return { lead, quiet, rows: rows.filter((row) => row.kind || row.games.length > 0) };
}

export function bpSportsHotRows(events: HotEvent[], t: BpSportsT): BpSportsRowModel[] {
  const byReason = new Map<string, HotEvent[]>();
  for (const event of events) {
    const key = reasonKey(event.reason);
    const held = byReason.get(key);
    if (held) held.push(event);
    else byReason.set(key, [event]);
  }
  const groups = [...byReason.entries()]
    .map(([reason, list]) => ({
      reason,
      list,
      top: list.reduce((best, event) => Math.max(best, event.score), 0),
    }))
    .sort((a, b) => b.top - a.top)
    .map((entry) => ({
      key: `hot:${entry.reason}`,
      title: reasonLabel(entry.reason, t),
      games: entry.list.map((event) => event.game),
    }));
  return [
    {
      key: "hot:top",
      title: t("Coming up for you"),
      description: t("From the teams, leagues and games you picked."),
      games: events.slice(0, 12).map((event) => event.game),
    },
    ...groups,
  ];
}
