import { CALENDAR_LEAGUES, calendarDiscipline, calendarSlice } from "./calendar-sports";
import { allowDirectHost, safeFetch } from "@/lib/safe-fetch";
import {
  isCalledOff,
  isCanceled,
  isFinishedStatus,
  isPostponed,
  publishedDateOnly,
} from "./event-status";
import { LEAGUES, LEAGUE_GROUPS, SITE_BASE } from "./espn-leagues";
import { parseEvents } from "./espn-parse";
import {
  boardDays,
  easternDay,
  gamesOnLocalDay,
  playingBoards,
  sportsDbTimestamp,
  tournamentDay,
} from "./slice-calendar";
import type { LeagueDef, SportsGame } from "./espn-types";
export { readSportsSlice, saveSportsSlice } from "./slice-storage";
import { parseDotaMatches } from "./opendota";
import { ESPORTS_GAMES } from "./esports-catalog";
import { fetchOneSchedule, ONE_LOGO } from "./providers/one-schedule";
import { boxingOnDay, fetchBoxingCalendars, mergeBoxingGames } from "./providers/boxing-schedule";
import { REGIONAL_DB_LEAGUES, REGIONAL_SOCCER_ALIASES } from "./regional-sports-catalog";
import { ADDITIONAL_LEAGUES } from "./additional-sports-catalog";
import { MOTORSPORT_LEAGUES } from "./motorsport-catalog";
import { loadMotorsportSchedule, utcCalendarDates } from "./motorsport-schedule-cache";
import { fetchLiveScoreboardEvents } from "./live-scoreboard";
import { EXPANDED_SPORTS_LEAGUES } from "./expanded-sports-catalog";
import { AUSTRALIAN_DB_LEAGUES } from "./australian-sports-catalog";
import { apiLeagueForHub, optionalApiHubSlice } from "./api-hub-leagues";
import { readSportsApiKey } from "./api-credentials";

const DB = "https://www.thesportsdb.com/api/v1/json/123";
// These public ESPN feeds allow CORS. Native can try them directly before its bridge fallback.
allowDirectHost(SITE_BASE);
allowDirectHost("https://sports.core.api.espn.com");
const dbLeague = (
  key: string,
  label: string,
  path: string,
  group: string,
  badge = "",
): LeagueDef => ({
  key,
  label,
  labelEn: label,
  tag: key,
  path,
  group,
  logo: badge ? `https://r2.thesportsdb.com/images/media/league/badge/${badge}.png` : "",
});
const esportsLogo = (id: string) => ESPORTS_GAMES.find((game) => game.id === id)!.logo;
export const HUB_LEAGUES = [
  ...LEAGUES,
  ...MOTORSPORT_LEAGUES,
  ...REGIONAL_DB_LEAGUES,
  ...EXPANDED_SPORTS_LEAGUES,
  ...AUSTRALIAN_DB_LEAGUES,
  ...ADDITIONAL_LEAGUES.filter((league) => /^\d+$/.test(league.path)),
  ...CALENDAR_LEAGUES,
  {
    ...dbLeague("DOTA2", "Dota 2", "opendota", "esports"),
    logo: ESPORTS_GAMES.find((game) => game.id === "dota2")!.logo,
  },
  dbLeague("LCK", "League of Legends · LCK", "4529", "esports", "llpp2i1705953103"),
  dbLeague("LEC", "League of Legends · LEC", "4530", "esports", "djubyo1705150930"),
  dbLeague("LPL", "League of Legends · LPL", "4528", "esports", "fqgzgl1706041210"),
  dbLeague("RLCS", "Rocket League", "5421", "esports", "q9qgwg1705154603"),
  // The esports rail fetches these two titles itself; there is no day-schedule feed for them.
  { ...dbLeague("CS2", "Counter-Strike 2", "esports-feed", "esports"), logo: esportsLogo("cs2") },
  { ...dbLeague("VALORANT", "VALORANT", "esports-feed", "esports"), logo: esportsLogo("valorant") },
  dbLeague("BOXING", "Boxing", "4445", "boxing", "j14hx41784791003"),
  // Schedule-only free feeds, requested only for the selected sports/leagues.
  dbLeague("OKTAGON", "Oktagon MMA", "5702", "combat", "4fqdkd1759141220"),
  {
    key: "ONE",
    label: "ONE Championship",
    labelEn: "ONE Championship",
    tag: "ONE",
    path: "official-one",
    group: "combat",
    logo: ONE_LOGO,
  },
  dbLeague("SUPERCARS", "Supercars Championship", "4489", "motorsport", "64f67s1770108650"),
  dbLeague("BTCC", "British Touring Car Championship", "4372", "motorsport", "a0xreq1556444753"),
  dbLeague("BRITISHGT", "British GT Championship", "4410", "motorsport", "w2h8gq1547547800"),
  dbLeague("WORLDSSP", "World Supersport", "5873", "motorsport", "1adg221775893214"),
];
export const HUB_GROUPS = [
  ...LEAGUE_GROUPS,
  { key: "boxing", label: "الملاكمة", labelEn: "Boxing", icon: "🥊" },
  { key: "esports", label: "الرياضات الإلكترونية", labelEn: "Esports", icon: "🎮" },
];
// A broad first visit across every offered sport. Saved choices, including an
// explicitly empty selection, take precedence in selectedSportsLeagues.
export const HUB_DEFAULTS = [
  "EPL",
  "UCL",
  "LALIGA",
  "SERIEA",
  "BUNDESLIGA",
  "LIGUE1",
  "BRASILEIRAO",
  "ROSHN",
  "EGYPT",
  "UAE",
  "QATAR",
  "NWSL",
  "NBA",
  "WNBA",
  "EUROLEAGUE",
  "NFL",
  "NCAAF",
  "MLB",
  "NHL",
  "UFC",
  "ONE",
  "F1",
  "NASCAR",
  "INDYCAR",
  "MOTOGP",
  "TENNIS",
  "TENNIS_WTA",
  "PGA",
  "LPGA",
  "URC",
  "IPL",
  "WPL",
  "AFL",
  "PLL",
  "VNL_M",
  "VNL_W",
  "EHF_CL",
  "BWF",
  "WTT",
  "WST",
  "PDC",
  "SUPER_NETBALL",
  "FIH_PRO",
  "UCI_WT",
  "FIS_ALPINE",
  "DIAMOND_LEAGUE",
  "NCAA_SOFTBALL",
  "BOXING",
  "DOTA2",
  "LCK",
  "CS2",
  "VALORANT",
];
export const hubLeague = (tag: string) => HUB_LEAGUES.find((l) => l.tag === tag);
export const dayStamp = (d: Date) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
/** ESPN's scoreboard rejects day ranges; a window is fetched as the whole months it touches. */
export function monthStamps(day: string, spanDays: number): string[] {
  const days = Array.from({ length: spanDays + 1 }, (_, i) => addDays(day, i));
  return [...new Set(days.map((one) => one.slice(0, 6)))];
}
/** Sparse calendars (fights, races, tournaments) are read a year at a time, across New Year too. */
export function yearStamps(day: string, spanDays: number): string[] {
  return [...new Set([day.slice(0, 4), addDays(day, spanDays).slice(0, 4)])];
}
/** Above this ESPN quietly answers with 25 games. */
const MOST_GAMES = 1000;
const UPCOMING_DAYS = 30;
/** Their games last for days, and stay on the board of every one of them. */
const LONG_EVENTS = new Set(["tennis", "golf", "motorsport", "cricket"]);

/** Where a game with this start is found, whatever became of it. */
export function gameBoard(league: Pick<LeagueDef, "key" | "path">, startMs: number): string {
  const eastern = league.path.includes("/") && !(apiLeagueForHub(league.key) && readSportsApiKey());
  const day = eastern ? easternDay(startMs) : dayStamp(new Date(startMs));
  return `${league.key}@${day}@live`;
}

/** The answers of several boards as one list. */
async function boardEvents(
  path: string,
  dates: string[],
  limit: number,
  signal: AbortSignal,
): Promise<Record<string, unknown>[]> {
  const pages = await Promise.all(
    dates.map((date, i) =>
      sportsJson(`${SITE_BASE}/${path}/scoreboard?dates=${date}&limit=${limit}`, signal).catch(
        (reason) => {
          // A next year or month that isn't published yet must not cost the games before it.
          if (i > 0 && /^Sports feed 4\d\d$/.test(reason?.message)) return { events: [] };
          throw reason;
        },
      ),
    ),
  );
  const events = pages.flatMap((page) => {
    if (!Array.isArray(page.events)) throw new Error("Invalid scoreboard response");
    return page.events as Record<string, unknown>[];
  });
  return [...new Map(events.map((event) => [event.id ?? event, event])).values()];
}
/** A day's games, with those still being played that only an earlier or later board holds. */
async function withPlaying(
  games: SportsGame[],
  day: string,
  asked: string[],
  read: (dates: string[]) => Promise<SportsGame[]>,
): Promise<SportsGame[]> {
  const boards = playingBoards(day).filter((board) => !asked.includes(board));
  if (!boards.length) return games;
  // The day itself is there: a board beside it that fails must not take it away.
  const beside = await read(boards).catch((): SportsGame[] => []);
  const known = new Set(games.map((game) => game.id));
  return [...games, ...beside.filter((game) => game.state === "in" && !known.has(game.id))];
}
export function addDays(day: string, n: number) {
  const d = new Date(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8));
  d.setDate(d.getDate() + n);
  return dayStamp(d);
}
export async function sportsJson(
  url: string,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const timer = setTimeout(abort, 9000);
  try {
    const response = await safeFetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Sports feed ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

type DbEvent = Record<string, string | null>;
export function parseDbEvents(events: DbEvent[], def: LeagueDef): SportsGame[] {
  return events.flatMap((e) => {
    if (e.idLeague && /^\d+$/.test(def.path) && e.idLeague !== def.path) return [];
    const ms = sportsDbTimestamp(e.strTimestamp, e.dateEvent, e.strTime);
    if (!e.idEvent || !Number.isFinite(ms)) return [];
    const dateOnly = publishedDateOnly(e.strTimestamp, e.dateEvent, e.strTime);
    const finished = isFinishedStatus(e.strStatus) || !!(e.strResult || "").trim();
    // The free schedule feed is not a live score service. Never infer LIVE from the clock.
    return [
      {
        id: e.idEvent,
        source: "thesportsdb-hub",
        league: def.tag,
        // Off until it has a new date: not one of those still to come.
        state: finished || isCalledOff(e.strStatus) ? ("post" as const) : ("pre" as const),
        // "Postponed" stays set on a game that has been played since.
        ...(isCalledOff(e.strStatus) || (!finished && e.strPostponed === "yes")
          ? { calledOff: true as const }
          : {}),
        ...(isPostponed(e.strStatus) || e.strPostponed === "yes"
          ? { postponed: true as const }
          : {}),
        ...(isCanceled(e.strStatus) ? { canceled: true as const } : {}),
        startMs: ms,
        ...(dateOnly ? { dateOnly } : {}),
        artwork: e.strThumb || undefined,
        poster: e.strPoster || undefined,
        detail: e.strStatus || "",
        home: {
          id: e.idHomeTeam || "",
          name: e.strHomeTeam || e.strEvent || def.labelEn,
          abbr: "",
          logo: e.strHomeTeamBadge || "",
          score: e.intHomeScore || "",
          winner: false,
        },
        away: {
          id: e.idAwayTeam || "",
          name: e.strAwayTeam || "",
          abbr: "",
          logo: e.strAwayTeamBadge || "",
          score: e.intAwayScore || "",
          winner: false,
        },
        context: {
          id: e.idEvent,
          name: e.strEvent || def.labelEn,
          round: e.strRound || "",
          draw: "",
          venue: e.strVenue || "",
          major: false,
        },
      },
    ];
  });
}

export async function fetchHubSlice(key: string, signal: AbortSignal): Promise<SportsGame[]> {
  const [leagueKey, day, mode] = key.split("@");
  if (leagueKey === "ONE") {
    const games = await fetchOneSchedule(signal);
    return games.filter((game) =>
      mode === "upcoming"
        ? game.state !== "post" && dayStamp(new Date(game.startMs)) >= day
        : dayStamp(new Date(game.startMs)) === day,
    );
  }
  if (leagueKey === "DOTA2") {
    if (mode === "upcoming") return [];
    const feeds = await Promise.allSettled([
      sportsJson("https://api.opendota.com/api/proMatches", signal).then((data) =>
        parseDotaMatches(data, false).filter((game) => dayStamp(new Date(game.startMs)) === day),
      ),
      ...(day === dayStamp(new Date())
        ? [
            sportsJson("https://api.opendota.com/api/live", signal).then((data) =>
              parseDotaMatches(data, true),
            ),
          ]
        : []),
    ]);
    const successful = feeds.filter(
      (feed): feed is PromiseFulfilledResult<SportsGame[]> => feed.status === "fulfilled",
    );
    if (!successful.length) throw new Error("Dota feeds are unavailable");
    return successful.flatMap((feed) => feed.value);
  }
  if (leagueKey === "SOCCER_ALL") {
    if (mode === "live")
      return parseSoccerBoard(
        await fetchLiveScoreboardEvents(
          `${SITE_BASE}/soccer/all/scoreboard`,
          day,
          signal,
          sportsJson,
        ),
      );
    const days = boardDays(day);
    const read = async (dates: string[]) =>
      parseSoccerBoard(await boardEvents("soccer/all", dates, MOST_GAMES, signal));
    const games = await read(days);
    return withPlaying(days.length > 1 ? gamesOnLocalDay(games, day) : games, day, days, read);
  }
  const def = HUB_LEAGUES.find((l) => l.key === leagueKey);
  if (!def) return [];
  // Esports rail titles: the match feeds carry their schedule, so a day slice has no source.
  if (def.path === "esports-feed") return [];
  if (calendarDiscipline(def)) return calendarSlice(def, day, mode, dayStamp(new Date()));
  const paidLeague = apiLeagueForHub(leagueKey);
  if (paidLeague && mode !== "upcoming" && readSportsApiKey()) {
    const { fetchApiSportsScoreboard } = await import("./providers/api-sports");
    const games = await optionalApiHubSlice(def.tag, day, mode, signal, fetchApiSportsScoreboard);
    if (games !== null) return games;
    // Retain public calendar access when the optional account is unavailable.
  }
  if (leagueKey === "BOXING") {
    const urls =
      mode === "upcoming"
        ? [`${DB}/eventsnextleague.php?id=${def.path}`]
        : utcCalendarDates(day).map((iso) => `${DB}/eventsday.php?d=${iso}&l=${def.path}`);
    const results = await Promise.allSettled([
      fetchBoxingCalendars(signal),
      Promise.all(
        urls.map(async (url) => {
          const data = await loadMotorsportSchedule(url, signal, sportsJson);
          return parseDbEvents((data.events ?? []) as DbEvent[], def);
        }),
      ).then((pages) => pages.flat()),
    ]);
    signal.throwIfAborted();
    if (results.every((result) => result.status === "rejected"))
      throw new Error("Boxing schedules unavailable");
    const official = results[0].status === "fulfilled" ? results[0].value : [];
    const supplemental = results[1].status === "fulfilled" ? results[1].value : [];
    return mergeBoxingGames(official, supplemental).filter((game) =>
      boxingOnDay(game, day, mode === "upcoming"),
    );
  }
  if (/^\d+$/.test(def.path)) {
    const urls =
      mode === "upcoming"
        ? [`${DB}/eventsnextleague.php?id=${def.path}`]
        : utcCalendarDates(day).map((iso) => `${DB}/eventsday.php?d=${iso}&l=${def.path}`);
    const pages = await Promise.all(
      urls.map(async (url) => {
        const data = await loadMotorsportSchedule(url, signal, sportsJson);
        if (!("events" in data)) throw new Error("Invalid schedule response");
        return parseDbEvents((data.events ?? []) as DbEvent[], def);
      }),
    );
    const games = [...new Map(pages.flat().map((game) => [game.id, game])).values()];
    return games.filter((game) =>
      mode === "upcoming"
        ? game.state !== "post" && dayStamp(new Date(game.startMs)) >= day
        : dayStamp(new Date(game.startMs)) === day,
    );
  }
  const calendar = ["combat", "motorsport", "golf", "tennis"].includes(def.group);
  const days = LONG_EVENTS.has(def.group) ? [day] : boardDays(day);
  const events =
    mode === "live"
      ? await fetchLiveScoreboardEvents(
          `${SITE_BASE}/${def.path}/scoreboard`,
          day,
          signal,
          sportsJson,
        )
      : mode === "upcoming"
        ? await boardEvents(
            def.path,
            (calendar ? yearStamps : monthStamps)(days[0], UPCOMING_DAYS + 1),
            MOST_GAMES,
            signal,
          )
        : await boardEvents(def.path, days, 200, signal);
  const games = parseEvents(events, def);
  if (mode === "live") return games;
  if (mode === "upcoming")
    return games.filter(
      (g) =>
        g.startMs >= new Date(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8)).getTime() &&
        g.state !== "post",
    );
  const ofDay =
    def.group === "tennis"
      ? tournamentDay(games, day)
      : days.length > 1
        ? gamesOnLocalDay(games, day)
        : games;
  return withPlaying(ofDay, day, days, async (dates) =>
    parseEvents(await boardEvents(def.path, dates, 200, signal), def),
  );
}

const SOCCER_ALIASES: Record<string, string> = {
  ...REGIONAL_SOCCER_ALIASES,
  "English Premier League": "EPL",
  LALIGA: "LALIGA",
  "Liga Portugal": "PRIMEIRA",
  "Argentine LPF": "ARG",
  "Brazil Serie A": "BRASILEIRAO",
  "Brazil Serie B": "BRASILEIRAOB",
  "Liga AUF Uruguaya": "URU",
  "Peru Liga 1": "PER",
  "Liga FUTVE": "VEN",
  "Bolivian Liga Profesional": "BOL",
  "Turkish Super Lig": "TUR",
  "Russian Premier": "RUS",
  "Italian Serie B": "SERIEB",
  "Keuken Kampioen Divisie": "EERSTE",
  "LALIGA 2": "LALIGA2",
  "Swedish Allsvenskan": "SWE",
  "Norwegian Eliteserien": "NOR",
  "Japanese J1 League": "JLEAGUE",
  "Liga de Expansión MX": "LIGAEXP",
  "South African Premier": "RSA",
  "Liga FPD": "CRC",
  "Salvadoran Primera": "SLV",
  "NCAAM Soccer": "NCAAMSOCCER",
  "NCAAW Soccer": "NCAAWSOCCER",
};
/** ESPN's aggregate soccer board replaces dozens of competing per-league requests. */
export function parseSoccerBoard(events: unknown[]): SportsGame[] {
  return events.flatMap((raw) => {
    const event = raw as { competitions?: { altGameNote?: string }[] };
    const name = event.competitions?.[0]?.altGameNote?.split(",")[0] ?? "";
    const def =
      LEAGUES.find((l) => l.key === SOCCER_ALIASES[name]) ??
      LEAGUES.find((l) => l.group === "soccer" && l.labelEn.toLowerCase() === name.toLowerCase());
    return def ? parseEvents([raw], def) : [];
  });
}
