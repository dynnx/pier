import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pushBigPicture } from "@/lib/big-picture";
import { useUiLanguage } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { getGroupLabel, type SportsGame } from "@/lib/sports/espn";
import { involvesTeam, useFavourites } from "@/lib/sports/favourites";
import { followsDriver, useDrivers } from "@/lib/sports/followed-drivers";
import { isLiveNow } from "@/lib/sports/front-page";
import { uncovered, useCoveredScores } from "@/lib/sports/hide-scores";
import { gamesOfTeams, showsOnlyMyTeams } from "@/lib/sports/home-rows";
import { eventCards, mergeSlices } from "@/lib/sports/hub-cache";
import { HUB_DEFAULTS, HUB_GROUPS, HUB_LEAGUES, dayStamp, hubLeague } from "@/lib/sports/hub-data";
import { currentLiveGames, liveDateRange, liveScoreboardKeys } from "@/lib/sports/live-schedule";
import {
  gamesInSportsSelection,
  selectedSportsLeagues,
  shownSportsLeagues,
  sportsSelectionScope,
} from "@/lib/sports/personalization";
import { syncSportsReminders } from "@/lib/sports/reminders";
import { isTeamSport } from "@/lib/sports/team-sport";
import { useFollowedEsportsTeams } from "@/views/sports/esports-follow-button";
import { useTitleRace, type TitleRace } from "@/views/sports/today/use-title-race";
import { useTodayEsports, type TodayEsports } from "@/views/sports/today/use-today-esports";
import { useSportsHub } from "@/views/sports/use-hub";
import { useYourEvents } from "@/views/sports/use-your-events";
import { useBpT } from "../bp-i18n";
import { useBpPersistedState } from "../bp-view-state";
import {
  bpSportsFront,
  bpSportsHotRows,
  bpSportsLeagueRows,
  type BpSportsFront,
} from "./bp-sports-rows";
import type { BpSportsMode, BpSportsRowModel, BpSportsSelect } from "./bp-sports-types";

const LIVE_SCOREBOARDS = liveScoreboardKeys(HUB_LEAGUES);
const UPCOMING_BROWSE_LIMIT = 16;
const TODAY_MS = 60_000;
const NOW_MS = 30_000;

export type BpSportsStatus = {
  busy: boolean;
  failed: boolean;
  failedKeys: string[];
  stale: boolean;
  at: number;
};

export type BpSportsState = {
  mode: BpSportsMode;
  setMode: (mode: BpSportsMode) => void;
  group: string;
  setGroup: (key: string) => void;
  groups: { key: string; label: string }[];
  showGroups: boolean;
  day: string;
  setDay: (day: string) => void;
  today: string;
  liveDays: ReadonlySet<string>;
  /** Every game of the chosen sports. */
  games: SportsGame[];
  now: number;
  esports: TodayEsports;
  race: TitleRace;
  /** The table would give away a race that has not been watched yet. */
  raceHidden: boolean;
  drivers: readonly string[];
  /** The sports shown, by key. */
  leagues: readonly string[];
  /** The front page, in "For you". */
  front: BpSportsFront | null;
  rows: BpSportsRowModel[];
  status: BpSportsStatus;
  empty: boolean;
  personalized: boolean;
  signature: string;
  open: BpSportsSelect;
  browse: (group: string) => void;
  refresh: () => void;
};

export function useBpSports(active: boolean): BpSportsState {
  const t = useBpT();
  const locale = useUiLanguage();
  const { settings } = useSettings();
  const fav = useFavourites();
  const [mode, setStoredMode] = useBpPersistedState<BpSportsMode>("sportsMode", "for-you");
  const [requestedGroup, setRequestedGroup] = useState("all");
  const [browsing, setBrowsing] = useState(false);
  const [today, setToday] = useState(() => dayStamp(new Date()));
  const [day, setDay] = useState(today);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setToday(dayStamp(new Date())), TODAY_MS);
    return () => clearInterval(timer);
  }, [active]);

  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), NOW_MS);
    return () => clearInterval(timer);
  }, [active, mode]);

  const stamped = useRef(today);
  useEffect(() => {
    if (stamped.current === today) return;
    const was = stamped.current;
    stamped.current = today;
    // Whoever reads the schedule at midnight stays on the day being read.
    if (mode !== "schedule") setDay((current) => (current === was ? today : current));
  }, [today, mode]);

  const selected = useMemo(
    () =>
      selectedSportsLeagues(HUB_LEAGUES, settings.sportsLeagues, !!fav.personalized, HUB_DEFAULTS),
    [settings.sportsLeagues, fav.personalized],
  );
  const chosen = settings.sportsLeagues.length > 0 || !!fav.personalized;
  const shown = useMemo(
    // Whoever chose sports sees those here. The main sports only join in before a choice is made.
    () => shownSportsLeagues(selected, settings.sportsMainSports && !chosen),
    [selected, settings.sportsMainSports, chosen],
  );
  const scope = useMemo(
    () => sportsSelectionScope(HUB_LEAGUES, shown, requestedGroup, browsing, ""),
    [shown, requestedGroup, browsing],
  );
  const { group, leagues } = scope;
  const groups = useMemo(
    () =>
      HUB_GROUPS.filter(
        (item) => scope.groups.has(item.key) || (browsing && item.key === group),
      ).map((item) => ({ key: item.key, label: getGroupLabel(item) })),
    [scope.groups, browsing, group, locale],
  );
  const esportsLeagues = useMemo(
    () => leagues.filter((key) => HUB_LEAGUES.find((def) => def.key === key)?.group === "esports"),
    [leagues],
  );

  const boardLeagues = useMemo(() => {
    if (mode === "live") return LIVE_SCOREBOARDS;
    const others = leagues.filter((key) => {
      const def = HUB_LEAGUES.find((item) => item.key === key);
      return def?.group !== "soccer" || /^\d+$/.test(def.path);
    });
    const soccer =
      group === "soccer" ||
      (group === "all" &&
        leagues.some((key) => HUB_LEAGUES.find((item) => item.key === key)?.group === "soccer"));
    return soccer ? ["SOCCER_ALL", ...others] : others;
  }, [leagues, group, mode]);

  const liveRange = useMemo(() => liveDateRange(today), [today]);
  // The front page is always about today; another day belongs to Schedule.
  const boardDay = mode === "live" ? liveRange : mode === "schedule" ? day : today;
  const boardOn = active && mode !== "hot" && mode !== "explore";
  const boardFeed = useSportsHub(
    boardLeagues,
    boardDay,
    boardOn,
    refresh,
    mode === "live" ? "live" : "day",
  );
  const boardGames = useMemo(
    () =>
      mode === "live"
        ? boardFeed.games
        : gamesInSportsSelection(boardFeed.games, HUB_LEAGUES, leagues),
    [boardFeed.games, leagues, mode],
  );
  const upcomingLeagues = useMemo(
    () => (browsing ? leagues.slice(0, UPCOMING_BROWSE_LIMIT) : leagues),
    [leagues, browsing],
  );
  const upcomingOn = active && mode !== "hot" && mode !== "live" && mode !== "explore";
  const upcomingFeed = useSportsHub(upcomingLeagues, today, upcomingOn, refresh, "upcoming");
  const upcomingGames = useMemo(
    () => gamesInSportsSelection(upcomingFeed.games, HUB_LEAGUES, leagues),
    [upcomingFeed.games, leagues],
  );

  const all = useMemo(
    () =>
      mergeSlices([
        { at: 1, games: upcomingGames },
        { at: 2, games: boardGames },
      ]),
    [boardGames, upcomingGames],
  );
  useEffect(() => syncSportsReminders(all), [all]);

  const hotOn = active && mode === "hot";
  const hotFeed = useYourEvents({
    seed: all,
    picked: selected,
    teams: fav.teams,
    active: hotOn,
    refresh,
    day: today,
    now,
  });
  const hot = hotFeed.events;

  const live = useMemo(() => boardGames.filter((game) => game.state === "in"), [boardGames]);
  const liveDays = useMemo(
    () => new Set(live.map((game) => dayStamp(new Date(game.startMs)))),
    [live],
  );
  const next = useMemo(
    () => eventCards(all.filter((game) => game.state === "pre" && game.startMs >= Date.now())),
    [all],
  );
  const filtered = useMemo(
    () => (group === "all" ? all : all.filter((game) => hubLeague(game.league)?.group === group)),
    [all, group],
  );
  const coming = useMemo(
    () =>
      next.filter((game) =>
        group === "all"
          ? shown.some((key) => HUB_LEAGUES.find((def) => def.key === key)?.tag === game.league)
          : hubLeague(game.league)?.group === group,
      ),
    [next, group, shown],
  );
  const busy =
    mode === "hot"
      ? hotFeed.loading
      : mode !== "explore" &&
        (boardFeed.pending > 0 || (mode !== "live" && upcomingFeed.pending > 0));
  const forYou = mode === "for-you";
  const drivers = useDrivers();
  const esportsTeams = useFollowedEsportsTeams();
  const esports = useTodayEsports(esportsLeagues, active && forYou, refresh);
  const ownMatches = settings.sportsOnlyMyTeams && fav.teams.length + esportsTeams.length > 0;
  const matches = useCoveredScores(
    useMemo(
      () =>
        ownMatches
          ? esports.games.filter((game) => esports.followed(esports.matchOf(game)!))
          : esports.games,
      [esports, ownMatches],
    ),
  );
  const onlyMine = showsOnlyMyTeams(settings.sportsOnlyMyTeams, fav.teams) && !browsing;
  const front = useMemo(() => {
    if (!forYou) return null;
    const own = (list: SportsGame[]) => (onlyMine ? gamesOfTeams(list, fav.teams) : list);
    const pitch = own(boardGames).filter((game) => hubLeague(game.league)?.group === "soccer");
    return bpSportsFront({
      t,
      games: [...own(filtered), ...matches],
      coming: own(coming),
      fights: next.filter((game) =>
        ["combat", "boxing"].includes(hubLeague(game.league)?.group || ""),
      ),
      pitchGame:
        pitch.find((game) => game.state === "in") ??
        pitch.find((game) => game.state === "pre") ??
        null,
      teams: fav.teams,
      mine: (game) => {
        const real = uncovered(game);
        const match = esports.matchOf(real);
        return (
          (match ? esports.followed(match) : fav.teams.some((team) => involvesTeam(game, team))) ||
          // Who starts is no secret; only the order is.
          !!real.field?.some((side) => followsDriver(drivers, side.name))
        );
      },
      now,
      group,
      busy: busy || esports.loading,
      asks: !chosen && !browsing,
      teamSport: leagues.some(isTeamSport),
      onlyMine,
      hidden: settings.sportsHiddenRows,
    });
  }, [
    forYou,
    filtered,
    coming,
    next,
    matches,
    esports,
    boardGames,
    fav.teams,
    drivers,
    now,
    group,
    busy,
    chosen,
    browsing,
    leagues,
    onlyMine,
    settings.sportsHiddenRows,
    locale,
  ]);
  const raceLive = filtered.find((game) => game.league === "F1" && isLiveNow(game));
  const race = useTitleRace(forYou && leagues.includes("F1"), now, raceLive);
  const raceMissed = front?.rows.some(
    (row) => row.kind === "missed" && row.games.some((game) => game.league === "F1"),
  );
  const raceHidden = settings.sportsHideScores || (!race.counting && (race.fresh || !!raceMissed));

  const rows = useMemo(() => {
    if (mode === "live") return bpSportsLeagueRows(currentLiveGames(boardGames), "live");
    if (mode === "schedule") return bpSportsLeagueRows(eventCards(boardGames), "schedule");
    if (mode === "hot") return bpSportsHotRows(hot, t);
    return front?.rows ?? [];
  }, [mode, boardGames, hot, locale, front]);

  const failed =
    mode === "hot"
      ? hotFeed.failed
      : boardFeed.failed + (mode === "live" ? 0 : upcomingFeed.failed) > 0;
  const failedKeys =
    mode === "hot"
      ? hotFeed.failedKeys
      : [...boardFeed.failedKeys, ...(mode === "live" ? [] : upcomingFeed.failedKeys)];
  const stale =
    mode === "hot" ? hotFeed.stale : boardFeed.stale || (mode !== "live" && upcomingFeed.stale);
  const at = mode === "hot" ? hotFeed.at : boardFeed.at || (mode === "live" ? 0 : upcomingFeed.at);

  const setMode = useCallback(
    (value: BpSportsMode) => {
      setStoredMode(value);
      if (value !== "schedule") setDay(today);
      if (value === "for-you" || value === "live") {
        setRequestedGroup("all");
        setBrowsing(false);
      }
    },
    [setStoredMode, setDay, today],
  );

  const browse = useCallback(
    (key: string) => {
      setBrowsing(true);
      setRequestedGroup(key);
      setStoredMode("for-you");
    },
    [setStoredMode],
  );

  const setGroup = useCallback((key: string) => {
    setRequestedGroup(key);
    setBrowsing(false);
  }, []);

  const open = useCallback<BpSportsSelect>((game) => {
    pushBigPicture({ kind: "sports-event", game });
  }, []);

  const refreshAll = useCallback(() => setRefresh((n) => n + 1), []);

  const signature = useMemo(
    () =>
      [
        mode,
        group,
        day,
        ...rows.map((row) => `${row.key}:${row.games.length}`),
        front?.lead?.id ?? "",
      ].join("|"),
    [mode, group, day, rows, front?.lead?.id],
  );

  return {
    mode,
    setMode,
    group,
    setGroup,
    groups,
    showGroups: mode === "for-you" || mode === "schedule",
    day,
    setDay,
    today,
    liveDays,
    games: filtered,
    esports,
    race,
    raceHidden,
    drivers,
    leagues,
    now,
    front,
    rows,
    status: { busy: busy || (forYou && esports.loading), failed, failedKeys, stale, at },
    // "For you" says so itself, where the big game would be.
    empty: mode !== "for-you" && mode !== "explore" && !busy && rows.length === 0,
    personalized: chosen,
    signature,
    open,
    browse,
    refresh: refreshAll,
  };
}
