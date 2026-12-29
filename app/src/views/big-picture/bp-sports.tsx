import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { getLeagueLabel } from "@/lib/sports/espn";
import type { SportsGame } from "@/lib/sports/espn-types";
import { leagueOf, type FavouriteTeam } from "@/lib/sports/favourites";
import {
  getSportsConsentServerSnapshot,
  getSportsConsentSnapshot,
  subscribeSportsConsent,
} from "@/lib/sports/consent";
import { HUB_LEAGUES } from "@/lib/sports/hub-data";
import { useView } from "@/lib/view";
import { usePageVisible } from "@/lib/visibility";
import { forceBpMeta, unpinBpMeta } from "./bp-focus-meta";
import { useBpT } from "./bp-i18n";
import { BP_CHIP_EDGE_MASK } from "./bp-library-chips";
import { BpRail, type BpRailEntry } from "./bp-rail";
import { useBpSportsAside } from "./sports/bp-sports-aside";
import { BpSportsBackdrop } from "./sports/bp-sports-backdrop";
import { BpSportsBigPicture } from "./sports/bp-sports-big-picture";
import { BpSportsWatchProvider } from "./sports/bp-sports-card";
import { BpSportsChips } from "./sports/bp-sports-chips";
import { BpSportsConsent } from "./sports/bp-sports-consent";
import { bpSportsDayEntries, type BpSportsDayOpen } from "./sports/bp-sports-day";
import { BpSportsDateBand } from "./sports/bp-sports-date-band";
import { BpSportsEmpty } from "./sports/bp-sports-empty";
import { BpSportsExplore } from "./sports/bp-sports-explore";
import {
  BpSportsAsk,
  bpSportsMissedEntries,
  BpSportsRounds,
  bpSportsRounds,
  bpSportsTitleEntries,
  bpSportsWhoEntries,
} from "./sports/bp-sports-lower";
import { BpSportsPersonalize } from "./sports/bp-sports-personalize";
import { BpSportsRow } from "./sports/bp-sports-row";
import {
  BpSportsExploreRow,
  BpSportsFollowTeams,
  BpSportsTeamCards,
} from "./sports/bp-sports-teams";
import { BpSportsWatchLoader } from "./sports/bp-sports-watch";
import { BpSportsWhoPanel } from "./sports/bp-sports-who-panel";
import { bpSportsWhoSubject, type BpSportsWhoSubject } from "./sports/bp-sports-who-subject";
import type { BpSportsMode } from "./sports/bp-sports-types";
import { useBpSports } from "./sports/use-bp-sports";
import { useBpRail } from "./use-bp-rail";
import { recoverBpFocus, setBpFocus } from "./use-bp-focus";
import { bpRailSignature, useBpLayoutReflow } from "./use-bp-row-layout";

const BAND_TOP = "calc(var(--bp-bar-h) + clamp(20px,2.6vh,36px))";

const DAY_SHUT: BpSportsDayOpen = { all: false, finished: false };

type BpSportsWatchFn = ((game: SportsGame) => boolean) | null;

/**
 * What was pressed goes away, so the ring moves to what came for it. Call it before the change: a ring
 * already in place is not sent to a neighbour first, which would scroll the page to that neighbour.
 */
function landOn(restoreKey: string) {
  let tries = 0;
  const land = (): void => {
    const target = document.querySelector<HTMLElement>(
      `[data-bp-restore-key="${CSS.escape(restoreKey)}"]`,
    );
    if (target && setBpFocus(target, { silent: true })) return;
    if ((tries += 1) < 20) window.requestAnimationFrame(land);
  };
  land();
}

function whoOf(team: FavouriteTeam): BpSportsWhoSubject | null {
  const league = leagueOf(team.leagueKey);
  return bpSportsWhoSubject({
    side: { ...team, score: "", winner: false },
    art: "",
    league,
    leagueTag: league?.tag ?? team.leagueKey,
    group: team.group,
    individual: false,
    source: undefined,
    profile: undefined,
  });
}

export function BpSports() {
  const consent = useSyncExternalStore(
    subscribeSportsConsent,
    getSportsConsentSnapshot,
    getSportsConsentServerSnapshot,
  );
  if (consent.status !== "accepted") return <BpSportsConsent />;
  return <BpSportsPage />;
}

function BpSportsPage() {
  const t = useBpT();
  const pageVisible = usePageVisible();
  const { stackKinds } = useView();
  const active = pageVisible && !stackKinds.includes("player");
  const sports = useBpSports(active);
  const { mode, group, rows, status, front, games, now, open, empty, setMode, setDay } = sports;
  const { esports, race, raceHidden, drivers, leagues } = sports;
  const [dayOpen, setDayOpen] = useState(DAY_SHUT);
  const [results, setResults] = useState<ReadonlySet<string>>(new Set());
  const [title, setTitle] = useState({ shown: false, all: false });
  const [whoStack, setWhoStack] = useState<BpSportsWhoSubject[]>([]);
  const who = whoStack[whoStack.length - 1] ?? null;
  const [browsed, setBrowsed] = useState("");
  const [tuning, setTuning] = useState(false);
  const [watch, setWatch] = useState<BpSportsWatchFn>(null);

  useEffect(() => {
    unpinBpMeta();
    forceBpMeta(null);
  }, []);

  useEffect(() => {
    setBrowsed("");
    setDayOpen(DAY_SHUT);
    setTitle({ shown: false, all: false });
  }, [mode, group]);

  const publishWatch = useCallback((next: BpSportsWatchFn) => setWatch(() => next), []);

  const { browse } = sports;
  const pickSport = useCallback(
    (key: string) => {
      landOn(`sports-group:${key}`);
      browse(key);
    },
    [browse],
  );
  const showMode = useCallback(
    (key: BpSportsMode) => {
      landOn(`sports-mode:${key}`);
      setMode(key);
    },
    [setMode],
  );
  const openTuning = useCallback(() => setTuning(true), []);
  const { refresh, today } = sports;

  const closeTuning = useCallback(() => {
    setTuning(false);
    window.requestAnimationFrame(() => recoverBpFocus());
  }, []);

  const lead = front?.lead;
  const anyLive =
    lead?.state === "in" || rows.some((row) => row.games.some((game) => game.state === "in"));

  const seedRow = front || mode === "schedule" ? -1 : rows.findIndex((row) => row.games.length > 0);
  const raceCovered = raceHidden && !title.shown;
  const aside = useBpSportsAside({
    game: front?.lead,
    games,
    now,
    race,
    raceHidden: raceCovered,
    drivers,
    t,
  });
  const entries = useMemo<BpRailEntry[]>(() => {
    const list: BpRailEntry[] = [];
    if (front)
      list.push({
        key: "lead",
        node: (
          <section data-bp-row data-bp-row-key="sports-lead" aria-label={t("Featured event")}>
            <BpSportsBigPicture
              game={front.lead}
              now={now}
              loading={status.busy}
              unavailable={status.failed}
              aside={aside}
              matchOf={esports.matchOf}
              onOpen={open}
              onCustomize={openTuning}
              onRetry={refresh}
            />
          </section>
        ),
      });
    for (const [index, row] of rows.entries()) {
      if (row.kind === "day") {
        const schedule = () => {
          setDay(today);
          showMode("schedule");
        };
        list.push(...bpSportsDayEntries(row, dayOpen, setDayOpen, open, schedule));
        continue;
      }
      if (row.kind === "title") {
        list.push(
          ...bpSportsTitleEntries({
            race,
            hidden: raceCovered,
            drivers,
            all: title.all,
            onShow: () => {
              landOn(`sports-driver:${race.rows[0].id}`);
              setTitle({ shown: true, all: false });
            },
            onAll: () => {
              landOn(`sports-driver:${race.rows[4].id}`);
              setTitle({ shown: true, all: true });
            },
            t,
          }),
        );
        continue;
      }
      if (row.kind === "missed") {
        list.push(
          ...bpSportsMissedEntries({
            title: row.title,
            games: row.games,
            shown: results,
            onToggle: (key) =>
              setResults((held) => {
                const next = new Set(held);
                if (!next.delete(key)) next.add(key);
                return next;
              }),
            onSelect: open,
            now,
          }),
        );
        continue;
      }
      if (row.kind === "who") {
        list.push(
          ...bpSportsWhoEntries({
            title: row.title,
            race,
            hidden: raceCovered,
            drivers,
            matches: esports.games.flatMap((game) => esports.matchOf(game) ?? []),
            onAll: openTuning,
            t,
          }),
        );
        continue;
      }
      if (row.kind === "rounds") {
        if (bpSportsRounds(race, now).length)
          list.push({
            key: row.key,
            node: (
              <BpSportsRounds
                title={row.title}
                race={race}
                games={games}
                now={now}
                onSelect={open}
                onDay={(day) => {
                  showMode("schedule");
                  setDay(day);
                }}
              />
            ),
          });
        continue;
      }
      let node;
      if (row.kind === "ask") node = <BpSportsAsk title={row.title} onCustomize={openTuning} />;
      else if (row.kind === "teams")
        node = (
          <BpSportsTeamCards
            title={row.title}
            teams={row.teams ?? []}
            board={games}
            offline={status.failed}
            onTeam={(team) => {
              const subject = whoOf(team);
              if (subject) setWhoStack([subject]);
            }}
            onCustomize={openTuning}
          />
        );
      else if (row.kind === "follow")
        node = (
          <BpSportsFollowTeams
            title={row.title}
            group={group}
            leagues={leagues}
            active={active}
            onCustomize={openTuning}
            onFollowed={landOn}
          />
        );
      else if (row.kind === "explore")
        node = (
          <BpSportsExploreRow
            title={row.title}
            onSport={pickSport}
            onAll={() => showMode("explore")}
          />
        );
      else
        node = (
          <BpSportsRow
            row={row}
            lead={
              row.key === "live"
                ? {
                    rowKey: row.key,
                    title: row.title,
                    action: t("All live"),
                    open: () => showMode("live"),
                  }
                : undefined
            }
            onSelect={open}
            autofocusFirst={index === seedRow}
          />
        );
      list.push({ key: row.key, node });
    }
    if (empty)
      list.push({
        key: "empty",
        node: (
          <BpSportsEmpty
            busy={status.busy}
            mode={mode}
            onToday={() => setDay(today)}
            personalized={sports.personalized}
            autofocus={mode !== "schedule"}
            onExplore={() => setMode("explore")}
            onPersonalize={openTuning}
          />
        ),
      });
    return list;
  }, [
    t,
    rows,
    front,
    games,
    now,
    aside,
    esports,
    race,
    raceCovered,
    drivers,
    leagues,
    results,
    title.all,
    seedRow,
    dayOpen,
    open,
    empty,
    setMode,
    showMode,
    pickSport,
    openTuning,
    refresh,
    active,
    group,
    status.busy,
    status.failed,
    mode,
    sports.personalized,
    setDay,
    today,
  ]);

  const signature = bpRailSignature([
    sports.signature,
    tuning ? "tune" : "",
    ...entries.map((entry) => entry.key),
  ]);
  const { railRef, activeRow, railShift } = useBpRail(signature, `${mode}:${group}`);
  useBpLayoutReflow({ railRef, signature, routeKey: "sports" });

  const brokenList = [...new Set(status.failedKeys.map((key) => key.split("@")[0]))].map((key) =>
    key === "SOCCER_ALL" ? "Soccer" : (HUB_LEAGUES.find((l) => l.key === key)?.labelEn ?? key),
  );
  const brokenNames =
    brokenList.slice(0, 3).join(", ") + (brokenList.length > 3 ? ` +${brokenList.length - 3}` : "");
  const note = status.busy
    ? ""
    : status.stale
      ? t("Showing saved schedules while feeds reconnect.")
      : status.failed
        ? `${t("Some feeds did not respond. Available events are still shown.")}${brokenNames ? ` · ${brokenNames}` : ""}`
        : "";

  return (
    <BpSportsWatchProvider watch={watch}>
      <div className="relative flex h-full flex-col">
        {(mode === "explore" || tuning) && (
          <BpSportsBackdrop subject={{ game: null, group: browsed || group }} />
        )}
        {anyLive && !tuning && <BpSportsWatchLoader onReady={publishWatch} />}

        {tuning ? (
          <div className="relative z-10 flex min-h-0 flex-1 flex-col">
            <BpSportsPersonalize onClose={closeTuning} />
          </div>
        ) : (
          <>
            <div
              className="relative z-10 flex shrink-0 flex-col gap-[clamp(7px,0.9vh,15px)] px-[var(--bp-gutter)] pb-[clamp(7px,0.96vh,16px)]"
              style={{
                paddingTop: BAND_TOP,
                maskImage: BP_CHIP_EDGE_MASK,
                WebkitMaskImage: BP_CHIP_EDGE_MASK,
              }}
            >
              <BpSportsChips
                mode={mode}
                onMode={sports.setMode}
                group={group}
                groups={sports.groups}
                onGroup={sports.setGroup}
                showGroups={sports.showGroups}
                onPersonalize={() => setTuning(true)}
                status={status}
                onRefresh={sports.refresh}
              />
              {mode === "schedule" && (
                <BpSportsDateBand
                  day={sports.day}
                  today={sports.today}
                  liveDays={sports.liveDays}
                  onSelect={sports.setDay}
                />
              )}
              {note !== "" && (
                <p
                  role="status"
                  className="text-[calc(clamp(11.5px,1.5vh,17px)*var(--bp-up,1))] font-medium text-ink-subtle"
                >
                  {note}
                </p>
              )}
            </div>

            {mode === "explore" ? (
              <BpSportsExplore onSport={pickSport} onFocusGroup={setBrowsed} />
            ) : (
              <BpRail
                railRef={railRef}
                entries={entries}
                activeRow={activeRow}
                railShift={railShift}
              />
            )}
          </>
        )}
        {who && (
          <BpSportsWhoPanel
            key={who.key}
            subject={who}
            leagueLabel={who.league ? getLeagueLabel(who.league) : ""}
            onClose={() => setWhoStack([])}
            onBack={() => setWhoStack((held) => held.slice(0, -1))}
            onSubject={(next) => setWhoStack((held) => [...held, next])}
          />
        )}
      </div>
    </BpSportsWatchProvider>
  );
}
