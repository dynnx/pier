import { CALENDAR_SOURCE } from "@/lib/sports/calendar-sports";
import { SportsSelect } from "./sports/sports-select";
import { SportsHotEventsSkeleton, SportsRailSkeleton } from "./sports/sports-skeletons";
import { LeagueLogo } from "./sports/league-logo";
import { lazy, Suspense, useMemo, useRef, useState, useEffect } from "react";
import { ArrowUp, CalendarDays } from "lucide-react";
import { SportsRefreshButton } from "./sports/refresh-button";
import { useT, useUiLanguage } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { useScrollMemory, useView } from "@/lib/view";
import { useSessionState } from "@/lib/session-state";
import { useSportsDay } from "./sports/use-sports-day";
import type { EsportsMatch } from "@/lib/sports/esports-feeds";
import { officialBroadcastSource } from "@/lib/sports/esports-streams";
import { getLeagueLabel, type SportsGame } from "@/lib/sports/espn";
import { involvesTeam, useFavourites } from "@/lib/sports/favourites";
import { dayStamp, HUB_DEFAULTS, HUB_GROUPS, HUB_LEAGUES, hubLeague } from "@/lib/sports/hub-data";
import { syncSportsReminders } from "@/lib/sports/reminders";
import { dayTimeline } from "@/lib/sports/front-page";
import { comingUp, pickBigPicture } from "@/lib/sports/sports-page";
import { currentLiveGames, liveDateRange, liveScoreboardKeys } from "@/lib/sports/live-schedule";
import { eventCards, gameKey, mergeSlices } from "@/lib/sports/hub-cache";
import { GameList, useNow } from "./sports/front-page";
import { BigPicture } from "./sports/page/big-picture";
import { ComingUp } from "./sports/page/coming-up";
import { FollowTeams } from "./sports/page/follow-teams";
import { TeamCards } from "./sports/page/team-cards";
import { YourSportsMenu } from "./sports/page/your-sports-menu";
import { HideScoresButton } from "./sports/hide-scores-button";
import { HubPitchSpotlight } from "./sports/hub-pitch-spotlight";
import { HubSchedule } from "./sports/hub-schedule";
import { SportsDateBar, buildDays } from "./sports/date-bar";
import { useSportsHub } from "./sports/use-hub";
import { isTeamSport } from "@/lib/sports/team-sport";
import { isAndroidTv } from "@/lib/platform";
import { MatchNight } from "./sports/match-night";
import { SportsToday } from "./sports/today";
import type { TodayProps } from "./sports/today/use-today";
import { useTodayEsports } from "./sports/today/use-today-esports";
import "./sports/hub.css";
import "./sports/esports-hub.css";
import "./sports/studio-look.css";
import "./sports/studio-cards.css";
import "./harbor-extras/studio-extras.css";
import "./sports/page/page.css";
import { SportsExplorer } from "./sports/sports-explorer";
import { SportIcon } from "./sports/sport-icon";
import {
  selectedSportsLeagues,
  shownSportsLeagues,
  sportsSelectionScope,
  gamesInSportsSelection,
} from "@/lib/sports/personalization";
import { forgetAskedTeam, useAskedTeam } from "@/lib/sports/open-found";
import { TeamProfileDialog } from "./sports/team-profile-link";
import { SportsAccessGate } from "./sports/access-gate";
import { SportsNoProviderNote } from "./sports/no-provider-note";
import { SportsPersonalizeHint } from "./sports/personalize-hint";
import { gamesOfTeams, showsHomeRow, showsOnlyMyTeams } from "@/lib/sports/home-rows";
import { hasSportsSource } from "@/lib/sports/enabled";
import { usePlaylists } from "@/lib/iptv/playlists-store";
import { HighlightsRow } from "./sports/highlights-row";
import { ChristmasRow, PlayoffRow } from "./sports/special-rows";

const LIVE_SCOREBOARDS = liveScoreboardKeys(HUB_LEAGUES);

const HotEvents = lazy(() => import("./sports/hot-events").then((m) => ({ default: m.HotEvents })));
const EsportsMatchRail = lazy(() =>
  import("./sports/esports-match-rail").then((m) => ({ default: m.EsportsMatchRail })),
);
const EsportsArena = lazy(() =>
  import("./sports/esports-hub").then((m) => ({ default: m.EsportsHub })),
);
const Personalize = lazy(() =>
  import("./sports/hub-personalize").then((m) => ({ default: m.HubPersonalize })),
);
const WatchNowRow = lazy(() =>
  import("./sports/watch-now-row").then((m) => ({ default: m.WatchNowRow })),
);
const LinkedEsportsMatch = lazy(() =>
  import("./sports/esports-match").then((m) => ({ default: m.EsportsMatchView })),
);

export function SportsView({ active = false }: { active?: boolean }) {
  const { sportsEvent } = useView();
  // A team asked for from the jump bar is not kept for a later visit.
  useEffect(() => {
    if (!active) forgetAskedTeam();
  }, [active]);
  return (
    <SportsAccessGate active={active}>
      {sportsEvent ? (
        <LinkedEsportsEvent match={sportsEvent} active={active} />
      ) : (
        <SportsHubView active={active} />
      )}
    </SportsAccessGate>
  );
}

function LinkedEsportsEvent({ match, active }: { match: EsportsMatch; active: boolean }) {
  const { goBack, openPlayer } = useView();
  return (
    <main className="sh-page">
      <Suspense fallback={null}>
        {active && (
          <LinkedEsportsMatch
            key={`${match.game}:${match.id}`}
            match={match}
            onClose={goBack}
            onWatch={(stream) => {
              const source = officialBroadcastSource(stream);
              if (source) openPlayer(source);
            }}
          />
        )}
      </Suspense>
    </main>
  );
}

function SportsHubView({ active = false }: { active?: boolean }) {
  const t = useT();
  const locale = useUiLanguage();
  const { settings } = useSettings();
  const fav = useFavourites();
  const { openMatchDetail } = useView();
  const askedTeam = useAskedTeam();
  const scrollRef = useRef<HTMLElement>(null);
  useScrollMemory("sports", scrollRef, active);
  const [tab, setTab] = useSessionState("sports.tab", "home");
  const [requestedGroup, setGroup] = useSessionState("sports.group", "all");
  const [browsing, setBrowsing] = useSessionState("sports.browsing", false);
  const [esportsHeroTarget, setEsportsHeroTarget] = useState<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = bodyRef.current?.animate(
      [
        { opacity: 0.6, transform: "translateY(4px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 220, easing: "ease-out" },
    );
    return () => animation?.cancel();
  }, [tab, requestedGroup]);
  const { today, day, setDay } = useSportsDay(active);
  const [refresh, setRefresh] = useState(0);
  const [setup, setSetup] = useState(false);
  const eventTrigger = useRef<{ element: HTMLElement; label: string | null } | null>(null);
  useEffect(() => {
    if (!active || !eventTrigger.current) return;
    let attempts = 0;
    let frame = 0;
    const restore = () => {
      const saved = eventTrigger.current;
      // Schedule rows can be remounted by viewport virtualization while the page is parked.
      const target = saved?.element.isConnected
        ? saved.element
        : saved?.label
          ? scrollRef.current?.querySelector<HTMLElement>(
              `[aria-label="${CSS.escape(saved.label)}"]`,
            )
          : null;
      if (target?.getClientRects().length) {
        target.focus({ preventScroll: true });
        eventTrigger.current = null;
      } else if (++attempts < 20) frame = requestAnimationFrame(restore);
      else eventTrigger.current = null;
    };
    frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  const [showTop, setShowTop] = useState(false);
  const [leagueFilter, setLeagueFilter] = useSessionState("sports.leagueFilter", "");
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
    () => sportsSelectionScope(HUB_LEAGUES, shown, requestedGroup, browsing, leagueFilter),
    [shown, requestedGroup, browsing, leagueFilter],
  );
  const { group, leagues } = scope;
  const personalGroups = HUB_GROUPS.filter(
    (g) => scope.groups.has(g.key) || (browsing && g.key === group),
  );
  const esportsLeagues = useMemo(
    () => leagues.filter((key) => HUB_LEAGUES.find((l) => l.key === key)?.group === "esports"),
    [leagues],
  );
  const sportsLeaguesSeenRef = useRef(false);
  useEffect(() => {
    if (!sportsLeaguesSeenRef.current) {
      sportsLeaguesSeenRef.current = true;
      return;
    }
    if (!setup) {
      setGroup("all");
      setLeagueFilter("");
      setBrowsing(false);
    }
  }, [settings.sportsLeagues]);
  const boardLeagues = useMemo(() => {
    if (tab === "live") return LIVE_SCOREBOARDS;
    if (scope.leagueFilter) return leagues;
    const others = leagues.filter((key) => {
      const def = HUB_LEAGUES.find((l) => l.key === key);
      return def?.group !== "soccer" || /^\d+$/.test(def.path);
    });
    return group === "soccer" ||
      (group === "all" &&
        leagues.some((key) => HUB_LEAGUES.find((l) => l.key === key)?.group === "soccer"))
      ? ["SOCCER_ALL", ...others]
      : others;
  }, [leagues, group, scope.leagueFilter, tab]);
  const liveRange = useMemo(() => liveDateRange(today), [today]);
  // The front page is always about today; another day belongs to Schedule.
  const boardDay = tab === "live" ? liveRange : tab === "schedule" ? day : today;
  const boardFeed = useSportsHub(
    boardLeagues,
    boardDay,
    active && (tab === "live" || group !== "esports") && tab !== "hot" && tab !== "explore",
    refresh,
    tab === "live" ? "live" : "day",
  );
  const board = {
    ...boardFeed,
    games: useMemo(
      () =>
        tab === "live"
          ? boardFeed.games
          : gamesInSportsSelection(boardFeed.games, HUB_LEAGUES, leagues),
      [boardFeed.games, leagues, tab],
    ),
  };
  const upcomingLeagues = useMemo(
    () => (browsing ? leagues.slice(0, 16) : leagues),
    [leagues, browsing],
  );
  const upcomingFeed = useSportsHub(
    upcomingLeagues,
    today,
    active && group !== "esports" && tab !== "hot" && tab !== "live" && tab !== "explore",
    refresh,
    "upcoming",
  );
  const upcoming = {
    ...upcomingFeed,
    games: useMemo(
      () => gamesInSportsSelection(upcomingFeed.games, HUB_LEAGUES, leagues),
      [upcomingFeed.games, leagues],
    ),
  };
  const all = useMemo(
    () =>
      mergeSlices([
        { at: 1, games: upcoming.games },
        { at: 2, games: board.games },
      ]),
    [board.games, upcoming.games],
  );
  const liveNow = useMemo(() => currentLiveGames(board.games), [board.games]);
  useEffect(() => syncSportsReminders(all), [all]);
  const next = useMemo(
    () => eventCards(all.filter((g) => g.state === "pre" && g.startMs >= Date.now())),
    [all],
  );
  const filtered = group === "all" ? all : all.filter((g) => hubLeague(g.league)?.group === group);
  const live = board.games.filter((g) => g.state === "in");
  const following = filtered.filter((g) => fav.teams.some((team) => involvesTeam(g, team)));
  const fights = next.filter((g) =>
    ["combat", "boxing"].includes(hubLeague(g.league)?.group || ""),
  );
  const coming = next.filter((g) =>
    group === "all"
      ? shown.some((k) => HUB_LEAGUES.find((l) => l.key === k)?.tag === g.league)
      : hubLeague(g.league)?.group === group,
  );
  const hiddenRows = settings.sportsHiddenRows;
  const onlyMine = showsOnlyMyTeams(settings.sportsOnlyMyTeams, fav.teams) && !browsing;
  const mine = (games: SportsGame[]) => (onlyMine ? gamesOfTeams(games, fav.teams) : games);
  const hasChannels = hasSportsSource(usePlaylists());
  const shownTeams = fav.teams.filter((team) => group === "all" || team.group === group);
  const now = useNow(active);
  const esports = useTodayEsports(
    esportsLeagues,
    active && !setup && tab === "home" && !browsing,
    refresh,
  );
  const timeline = useMemo(
    () => (onlyMine ? gamesOfTeams(filtered, fav.teams) : filtered),
    [all, group, onlyMine, fav.teams],
  );
  const lead = pickBigPicture(timeline, fav.teams, now);
  const todays = useMemo(() => dayTimeline(timeline, fav.teams, now), [timeline, fav.teams, now]);
  const quiet = !todays.now.length && !todays.later.length && !todays.anytime.length;
  // Today is already in the list above, when that list is on.
  const ahead = (games: SportsGame[]) =>
    games.filter(
      (game) =>
        game.startMs > now &&
        (!showsHomeRow(hiddenRows, "schedule") || dayStamp(new Date(game.startMs)) !== today),
    );
  const teamsAhead = showsHomeRow(hiddenRows, "teams")
    ? ahead(following.filter((g) => g.state === "pre" && (!lead || gameKey(g) !== gameKey(lead))))
    : [];
  // What stands above "Coming up" is not in it a second time.
  const listed = new Set([...teamsAhead, ...(lead ? [lead] : [])].map(gameKey));
  const editTeams = useRef<HTMLButtonElement>(null);
  const [multiviewTarget, setMultiviewTarget] = useState<HTMLElement | null>(null);
  const [pickerTarget, setPickerTarget] = useState<HTMLElement | null>(null);
  const pitchGames = mine(board.games).filter((g) => hubLeague(g.league)?.group === "soccer");
  const pitchGame =
    pitchGames.find((g) => g.state === "in") || pitchGames.find((g) => g.state === "pre");
  const open = (game: SportsGame) => {
    const trigger = document.activeElement;
    eventTrigger.current =
      trigger instanceof HTMLElement
        ? { element: trigger, label: trigger.getAttribute("aria-label") }
        : null;
    if (
      game.source === "thesportsdb-hub" ||
      game.source === CALENDAR_SOURCE ||
      game.source === "opendota" ||
      ["combat", "motorsport", "golf"].includes(hubLeague(game.league)?.group || "")
    )
      openMatchDetail(
        game,
        all.filter((item) => item.league === game.league && item.context?.id === game.context?.id),
      );
    else openMatchDetail(game);
  };
  const showTab = (key: string) => {
    setTab(key);
    if (key === "home" || key === "live") {
      setLeagueFilter("");
      setGroup("all");
      setBrowsing(false);
    }
    if (key !== tab) scrollRef.current?.scrollTo({ top: 0 });
  };
  const browseSport = (key: string) => {
    setBrowsing(true);
    setGroup(key);
    setLeagueFilter("");
    setTab("home");
    scrollRef.current?.scrollTo({ top: 0 });
  };
  const busy =
    tab !== "hot" &&
    tab !== "explore" &&
    (tab === "live" || group !== "esports") &&
    (board.pending > 0 || (tab !== "live" && upcoming.pending > 0));
  const failures =
    group === "esports" && tab !== "live"
      ? 0
      : board.failed + (tab === "live" ? 0 : upcoming.failed);
  const statusStale = board.stale || (tab !== "live" && upcoming.stale);
  const brokenLeagues = useMemo(
    () => [
      ...new Set(
        [...board.failedKeys, ...(tab === "live" ? [] : upcoming.failedKeys)]
          .map((key) => key.split("@")[0])
          .map((key) =>
            key === "SOCCER_ALL"
              ? "Soccer"
              : HUB_LEAGUES.find((l) => l.key === key)?.labelEn || key,
          ),
      ),
    ],
    [board.failedKeys, upcoming.failedKeys, tab],
  );
  const brokenShown =
    brokenLeagues.slice(0, 3).join(", ") +
    (brokenLeagues.length > 3 ? ` +${brokenLeagues.length - 3}` : "");
  const latest = board.at || (tab === "live" ? 0 : upcoming.at);
  const days = buildDays(new Date(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8)));
  const dateTitle = new Date(
    +day.slice(0, 4),
    +day.slice(4, 6) - 1,
    +day.slice(6, 8),
  ).toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" });
  const front: TodayProps = {
    games: timeline,
    esports,
    leagues,
    group,
    teams: fav.teams,
    asks: !chosen,
    active: active && !setup,
    now,
    onOpen: open,
    onSchedule: () => {
      setDay(today);
      setTab("schedule");
      scrollRef.current?.scrollTo({ top: 0 });
    },
    onCustomize: () => setSetup(true),
  };
  // Google TV keeps the page it has.
  const night = !isAndroidTv();
  const todayPage =
    timeline.length + esports.games.length > 0 &&
    (night ? (
      <MatchNight {...front} multiviewRef={setMultiviewTarget} pickerRef={setPickerTarget} />
    ) : (
      <SportsToday {...front} />
    ));
  const waiting = (
    <div className="sn-wait">
      <BigPicture
        game={undefined}
        now={now}
        loading={busy || esports.loading}
        unavailable={failures > 0 || esports.unavailable}
        active={active && !setup}
        onOpen={open}
        onCustomize={() => setSetup(true)}
        onRetry={() => setRefresh((n) => n + 1)}
      />
    </div>
  );
  return (
    <main
      ref={scrollRef}
      className="sports-hub"
      onScroll={(e) => setShowTop(e.currentTarget.scrollTop > 700)}
      aria-label={t("Sports")}
    >
      <header className="sh-masthead">
        <div>
          <h1>{t("Sports")}</h1>
        </div>
        <div className="sh-head-actions">
          {tab !== "hot" && (
            <span
              className={failures || statusStale ? "sh-update-status" : "sr-only"}
              role="status"
              title={brokenLeagues.length ? brokenLeagues.join(", ") : undefined}
            >
              {busy
                ? t("Updating schedules…")
                : failures || statusStale
                  ? t("Some schedules are unavailable")
                  : t("Up to date")}
            </span>
          )}
          <HideScoresButton />
          {(tab === "home" || tab === "schedule") && (
            <YourSportsMenu
              groups={personalGroups}
              value={group}
              onPick={(key) => {
                setGroup(key);
                setLeagueFilter("");
                setBrowsing(browsing && key === group && !scope.groups.has(key));
              }}
              onExplore={() => {
                setTab("explore");
                setGroup("all");
              }}
            />
          )}
          <SportsPersonalizeHint active={active && !setup && !night} onPersonalize={() => setSetup(true)} />
          <SportsRefreshButton busy={busy} onRefresh={() => setRefresh((n) => n + 1)} />
        </div>
      </header>
      <nav className="sh-view-tabs" aria-label={t("Sports navigation")}>
        {[
          ["home", "For you"],
          ["live", "Live now"],
          ["schedule", "Schedule"],
          ["explore", "All sports"],
          ["hot", "Your events"],
        ].map(([key, label]) => (
          <button key={key} aria-pressed={tab === key} onClick={() => showTab(key)}>
            {t(label)}
          </button>
        ))}
      </nav>
      {tab === "home" &&
        group === "esports" &&
        !browsing &&
        !esports.loading &&
        !esports.games.length && <div className="sh-carousel" ref={setEsportsHeroTarget} />}
      <div
        className="sh-body"
        data-front={(tab === "home" && group !== "esports") || undefined}
        ref={bodyRef}
      >
        {tab !== "home" && <SportsNoProviderNote />}
        {tab === "schedule" && group !== "esports" && (
          <>
            <div className="sh-date-dock">
              <button
                className="sh-icon"
                aria-label={t("Jump to today")}
                onClick={() => setDay(today)}
              >
                <CalendarDays size={18} />
              </button>
              <SportsDateBar
                days={days}
                selected={day}
                today={today}
                liveDays={new Set(live.map((game) => dayStamp(new Date(game.startMs))))}
                onSelect={setDay}
              />
              <label className="sh-calendar-input" title={t("Choose date")}>
                <CalendarDays size={18} />
                <input
                  type="date"
                  aria-label={t("Choose date")}
                  value={`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`}
                  onChange={(e) => {
                    if (e.target.value) setDay(e.target.value.replaceAll("-", ""));
                  }}
                />
              </label>
              <SportsSelect
                className="sh-league-select"
                ariaLabel={t("Filter by league")}
                value={scope.leagueFilter}
                onChange={setLeagueFilter}
                options={[
                  {
                    value: "",
                    label: t("All leagues"),
                    left: <SportIcon name="trophy" size={20} />,
                  },
                  ...scope.options.map((l) => ({
                    value: l.key,
                    label: getLeagueLabel(l),
                    left: <LeagueLogo league={l} size={20} />,
                  })),
                ]}
              />
            </div>
          </>
        )}
        {tab !== "hot" && group !== "esports" && (statusStale || failures > 0) && (
          <div className="sh-feed-note" role="status">
            <span>
              {t(
                tab === "live"
                  ? "Some live scores are unavailable."
                  : statusStale
                    ? "Showing saved schedules while feeds reconnect."
                    : "Some feeds did not respond. Available events are still shown.",
              )}
              {brokenLeagues.length > 0 && ` · ${brokenShown}`}
              {latest > 0 &&
                ` · ${t("Last update")} ${new Date(latest).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}`}
            </span>
            <button
              className="sh-text-button"
              disabled={busy}
              onClick={() => setRefresh((n) => n + 1)}
            >
              {t("Retry")}
            </button>
          </div>
        )}
        {tab !== "explore" && tab !== "hot" && tab !== "live" && group === "esports" && (
          <Suspense fallback={<SportsRailSkeleton />}>
            {!browsing &&
              tab === "home" &&
              (esports.games.length > 0 ? todayPage : esports.loading && waiting)}
            {browsing ? (
              <EsportsArena active={active && !setup} refresh={refresh} />
            ) : (
              <EsportsMatchRail
                heroTarget={
                  tab === "home" && !esports.loading && !esports.games.length
                    ? esportsHeroTarget
                    : null
                }
                leagueKeys={leagues}
                active={active && !setup}
                refresh={refresh}
                onExplore={() => setBrowsing(true)}
              />
            )}
          </Suspense>
        )}
        {tab === "home" && group !== "esports" && (
          <>
            {scope.options.length > 1 && group !== "all" && (
              <div className="sn-leagues" role="group" aria-label={t("Filter by league")}>
                {[undefined, ...scope.options].map((item) => (
                  <button
                    key={item?.key ?? ""}
                    type="button"
                    aria-pressed={scope.leagueFilter === (item?.key ?? "")}
                    onClick={() => setLeagueFilter(item?.key ?? "")}
                  >
                    {item ? getLeagueLabel(item) : t("All")}
                  </button>
                ))}
              </div>
            )}
            {todayPage || waiting}
            {(!night || !todayPage) && <span ref={setMultiviewTarget} className="sn-multiview" />}
            {showsHomeRow(hiddenRows, "teamCards") && shownTeams.length > 0 && (
              <TeamCards
                teams={shownTeams}
                board={all}
                offline={failures > 0}
                onOpen={open}
                onCustomize={() => setSetup(true)}
                editRef={editTeams}
              />
            )}
            {hasChannels && showsHomeRow(hiddenRows, "watch") && (
              <Suspense fallback={null}>
                <WatchNowRow
                  games={mine(board.games)}
                  active={active && !setup}
                  multiviewTarget={multiviewTarget}
                  pickerTarget={pickerTarget}
                />
              </Suspense>
            )}
            <GameList title={t("Coming up for your teams")} games={teamsAhead} onOpen={open} />
            {showsHomeRow(hiddenRows, "coming") && (
              <ComingUp
                games={comingUp(ahead(mine(coming)).filter((game) => !listed.has(gameKey(game))))}
                limit={quiet ? 8 : 4}
                onOpen={open}
              />
            )}
            {showsHomeRow(hiddenRows, "teamCards") &&
              !fav.teams.length &&
              leagues.some(isTeamSport) && (
                <FollowTeams
                  group={group}
                  leagues={leagues}
                  active={active && !setup}
                  onCustomize={() => setSetup(true)}
                  // The tiles give way to the team's own card, so the keyboard goes there too.
                  onFollowed={() =>
                    requestAnimationFrame(() => editTeams.current?.focus({ preventScroll: true }))
                  }
                />
              )}
            {(group === "all" || group === "combat" || group === "boxing") &&
              !onlyMine &&
              showsHomeRow(hiddenRows, "fights") && (
                <GameList title={t("Fight nights")} games={fights} onOpen={open} />
              )}
            {showsHomeRow(hiddenRows, "highlights") && (
              <HighlightsRow
                leagueKeys={leagues}
                teams={shownTeams}
                onlyMine={onlyMine}
                active={active && !setup}
                refresh={refresh}
              />
            )}
            {showsHomeRow(hiddenRows, "christmas") && (
              <ChristmasRow
                leagueKeys={leagues}
                filter={mine}
                onOpen={open}
                active={active}
                refresh={refresh}
              />
            )}
            {showsHomeRow(hiddenRows, "playoffs") && (
              <PlayoffRow leagueKeys={leagues} onOpen={open} active={active} refresh={refresh} />
            )}
            {pitchGame && showsHomeRow(hiddenRows, "spotlight") && (
              <HubPitchSpotlight game={pitchGame} active={active} onOpen={open} />
            )}
            {group === "all" &&
              esportsLeagues.length > 0 &&
              showsHomeRow(hiddenRows, "esports") && (
                <Suspense fallback={<SportsRailSkeleton />}>
                  <EsportsMatchRail
                    leagueKeys={esportsLeagues}
                    active={active && !setup}
                    refresh={refresh}
                    onExplore={() => {
                      setBrowsing(true);
                      setGroup("esports");
                      setLeagueFilter("");
                      scrollRef.current?.scrollTo({ top: 0 });
                    }}
                  />
                </Suspense>
              )}
            <SportsNoProviderNote />
          </>
        )}
        {tab === "live" && (
          <>
            {hasChannels && (
              <Suspense fallback={null}>
                <WatchNowRow games={liveNow} active={active && !setup} onlyMultiview />
              </Suspense>
            )}
            <HubSchedule
              key="live-now"
              title={t("Live now")}
              games={liveNow}
              onOpen={open}
              stale={board.stale}
              loading={busy}
              failed={failures > 0 || board.stale}
              liveOnly
            />
            {(group === "all" || group === "esports") && (
              <Suspense fallback={<SportsRailSkeleton />}>
                <EsportsMatchRail
                  liveOnly
                  active={active && !setup}
                  refresh={refresh}
                  onExplore={() => {
                    setTab("home");
                    setBrowsing(true);
                    setGroup("esports");
                    setLeagueFilter("");
                    scrollRef.current?.scrollTo({ top: 0 });
                  }}
                />
              </Suspense>
            )}
          </>
        )}
        {tab === "schedule" && group !== "esports" && (
          <HubSchedule
            title={dateTitle}
            games={board.games}
            onOpen={open}
            stale={board.stale}
            loading={board.pending > 0}
            failed={board.failed > 0}
          />
        )}
        {tab === "hot" && (
          <Suspense fallback={<SportsHotEventsSkeleton />}>
            <HotEvents
              seed={all}
              active={active && !setup}
              refresh={refresh}
              favourites={fav.teams}
              picked={selected}
              onOpen={open}
              onExplore={() => setTab("explore")}
              onPersonalize={() => setSetup(true)}
            />
          </Suspense>
        )}
        {tab === "explore" && <SportsExplorer onSport={browseSport} />}
        <footer className="sh-footer">
          <span>{t("Schedules and scores: ESPN · TheSportsDB")}</span>
          <span>{t("Coverage varies by league. Streams depend on your available sources.")}</span>
          <span>
            {t(
              "Use only sources you are authorized to access. Pier does not bypass subscriptions or access restrictions.",
            )}
          </span>
        </footer>
      </div>
      {showTop && (
        <button
          className="sh-back-top"
          aria-label={t("Back to top")}
          onClick={() => {
            scrollRef.current?.scrollTo({
              top: 0,
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                ? "instant"
                : "smooth",
            });
            scrollRef.current
              ?.querySelector<HTMLButtonElement>(".sh-masthead button")
              ?.focus({ preventScroll: true });
          }}
        >
          <ArrowUp size={18} />
          {t("Back to top")}
        </button>
      )}
      <Suspense fallback={null}>
        {setup && <Personalize selected={selected} onClose={() => setSetup(false)} />}{" "}
      </Suspense>
      {active && askedTeam && (
        <Suspense fallback={null}>
          <TeamProfileDialog
            key={`${askedTeam.league}:${askedTeam.id}`}
            team={askedTeam}
            onClose={forgetAskedTeam}
          />
        </Suspense>
      )}
    </main>
  );
}
