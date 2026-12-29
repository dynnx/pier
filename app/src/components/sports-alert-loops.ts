import { useEffect } from "react";
import { t } from "@/lib/i18n";
import { isAndroidTv } from "@/lib/platform";
import { useSettings } from "@/lib/settings";
import type { SportsGame } from "@/lib/sports/espn-types";
import { involvesTeam, readFavourites } from "@/lib/sports/favourites";
import { followsEsportsMatch, readFollowedEsportsTeams } from "@/lib/sports/esports-followed-teams";
import type { EsportsGameId } from "@/lib/sports/esports-feeds";
import { coverScore, scoresAreHidden } from "@/lib/sports/hide-scores";
import { sendSportsAlert, type SportsAlert } from "@/lib/sports/alert-sink";
import {
  mayBePlaying,
  scoreNews,
  type KnownScores,
  type ScoreNews,
} from "@/lib/sports/score-alerts";
import {
  readSportsReminders,
  remindedGame,
  reminderId,
  syncSportsReminders,
  type SportsReminder,
} from "@/lib/sports/reminders";
import { dueTeamGames, readSentReminders, writeSentReminders } from "@/lib/sports/team-reminders";
import {
  fetchLiveChannels,
  liveAlertStep,
  readLiveAlerts,
  recordSeenLive,
} from "@/lib/sports/live-alerts";
import { gameKey } from "@/lib/sports/hub-cache";
import {
  BOARDS_MS,
  closeGameBoards,
  closeGameLink,
  closeGamesToTell,
  closeGameText,
  readCloseGames,
  retryAfter,
  writeCloseGames,
} from "@/lib/sports/close-game";
import { liveDateRange } from "@/lib/sports/live-schedule";

const DUE_MS = 30_000;
const LIVE_MS = 2 * 60_000;
const SCORE_MS = 60_000;
/** A minimized window still tells the scores, but asks half as often. */
const HIDDEN_SCORE_MS = 2 * 60_000;
const CLOSE_MS = 60_000;

/** One window does the work when several are open. */
async function alone(name: string, run: () => Promise<void>): Promise<void> {
  if (navigator.locks)
    await navigator.locks.request(name, { ifAvailable: true }, (lock) =>
      lock ? run() : undefined,
    );
  else await run();
}

/** What a window remembers for itself is told by one window, the first; when it closes, the next goes on. */
function whileFirst(name: string, signal: AbortSignal, run: () => void): void {
  if (!navigator.locks) return run();
  navigator.locks
    .request(name, { signal }, () => {
      run();
      return new Promise<void>((done) => signal.addEventListener("abort", () => done()));
    })
    .catch(() => {
      if (!signal.aborted) run();
    });
}

/** The leagues followed teams play in. A club also plays in the cups and Europe, so its games are looked for in the picked soccer leagues. */
async function followedLeagues(leagues: string[]): Promise<string[]> {
  const { HUB_LEAGUES } = await import("@/lib/sports/hub-data");
  const groupOf = (key: string) => HUB_LEAGUES.find((def) => def.key === key)?.group;
  const { teams } = readFavourites();
  const soccer = teams.some((team) => groupOf(team.leagueKey) === "soccer");
  return [
    ...new Set([
      ...teams.map((team) => team.leagueKey),
      ...(soccer ? leagues.filter((key) => groupOf(key) === "soccer") : []),
    ]),
  ];
}

/** The coming games of every followed team, esports included. */
async function followedGames(
  leagues: string[],
  signal: AbortSignal,
): Promise<{ games: SportsGame[]; complete: boolean }> {
  const [{ fetchHubSlice, dayStamp }, esports, { esportsSportsGame }, keys] = await Promise.all([
    import("@/lib/sports/hub-data"),
    import("@/lib/sports/esports-feeds"),
    import("@/lib/sports/esports-sports-game"),
    followedLeagues(leagues),
  ]);
  const { teams } = readFavourites();
  const day = dayStamp(new Date());
  const followed = readFollowedEsportsTeams();
  const answers = await Promise.allSettled([
    ...keys.map((key) =>
      fetchHubSlice(`${key}@${day}@upcoming`, signal).then((games) =>
        games.filter((game) => teams.some((team) => involvesTeam(game, team))),
      ),
    ),
    ...[...new Set(followed.map((team) => team.game))].map((game) =>
      esports
        .fetchEsportsFeed(game, { signal })
        .then((feed) =>
          feed.matches
            .filter((match) => followsEsportsMatch(followed, match))
            .map(esportsSportsGame),
        ),
    ),
  ]);
  return {
    games: answers.flatMap((answer) => (answer.status === "fulfilled" ? answer.value : [])),
    complete: answers.every((answer) => answer.status === "fulfilled"),
  };
}

let schedule: { leagues: string; until: number; games: Promise<SportsGame[]> } | null = null;
let scheduleFails = 0;

/** One answer for both loops, kept for a quarter of an hour, or shorter when a part is missing. */
function followedSchedule(leagues: string): Promise<SportsGame[]> {
  const followed = JSON.stringify([
    leagues,
    readFavourites().teams.map((team) => team.id),
    readFollowedEsportsTeams().map((team) => team.id),
  ]);
  if (schedule?.leagues !== followed || Date.now() >= schedule.until) {
    const mine = { leagues: followed, until: Date.now() + BOARDS_MS };
    const settled = (complete: boolean) => {
      scheduleFails = complete ? 0 : scheduleFails + 1;
      if (!complete) mine.until = Date.now() + retryAfter(scheduleFails);
    };
    const games = followedGames(
      leagues.split(",").filter(Boolean),
      AbortSignal.timeout(60_000),
    ).then(
      (answer) => {
        settled(answer.complete);
        return answer.games;
      },
      (): SportsGame[] => {
        settled(false);
        return [];
      },
    );
    schedule = Object.assign(mine, { games });
  }
  return schedule.games;
}

export function useTeamReminders(allowed: boolean): void {
  const { settings } = useSettings();
  const on = allowed && settings.sportsTeamReminders;
  const leagues = settings.sportsLeagues.join(",");
  useEffect(() => {
    if (!on) return;
    const controller = new AbortController();
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const games = await followedSchedule(leagues);
        await alone("harbor-sports-team-reminders", async () => {
          const sent = readSentReminders();
          const own = readSportsReminders().map((reminder) => {
            const game = remindedGame(reminder, games);
            return game ? { ...reminder, id: reminderId(game) } : reminder;
          });
          const due = dueTeamGames(games, sent, own, reminderId, Date.now());
          if (!due.length || controller.signal.aborted) return;
          for (const game of due) {
            const shown = await sendSportsAlert({
              title: `${game.away.name} · ${game.home.name}`,
              body: [startsIn(game.startMs), game.league].join(" · "),
            });
            if (shown) sent[gameKey(game)] = game.startMs;
          }
          writeSentReminders(sent);
        });
      } catch {
        /* The next tick tries again. */
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), DUE_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [on, leagues]);
}

/** A game counts as told only once its alert was really shown. */
export async function tellCloseGames(
  due: SportsGame[],
  told: ReturnType<typeof readCloseGames>,
): Promise<void> {
  for (const game of due) {
    const alert = { ...closeGameText(game, scoresAreHidden(), t), link: closeGameLink(game) };
    if (await sendSportsAlert(alert)) told[gameKey(game)] = { game, at: Date.now() };
  }
  writeCloseGames(told);
}

/**
 * Tells once when a followed team's game is close near its end. The boards of followed leagues are
 * read every 15 minutes, every minute only while a followed team is playing, and one that did not
 * answer again after 1, 2, 4 and 8 minutes.
 */
export function useCloseGameAlerts(allowed: boolean): void {
  const { settings } = useSettings();
  const on = allowed && settings.sportsCloseGameAlerts;
  const leagues = settings.sportsLeagues.join(",");
  useEffect(() => {
    if (!on) return;
    const controller = new AbortController();
    const plan = closeGameBoards();
    let busy = false;
    const tick = async () => {
      if (busy || !readFavourites().teams.length) return;
      const now = Date.now();
      const due = plan.due(now);
      if (!due.length) return;
      busy = true;
      try {
        await alone("harbor-sports-close-games", async () => {
          const { fetchHubSlice, dayStamp } = await import("@/lib/sports/hub-data");
          const all = due === "all";
          const keys = all ? await followedLeagues(leagues.split(",").filter(Boolean)) : due;
          const range = liveDateRange(dayStamp(new Date()));
          const { teams } = readFavourites();
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]);
          const boards = await Promise.allSettled(
            keys.map((key) => fetchHubSlice(`${key}@${range}@live`, signal)),
          );
          if (controller.signal.aborted) return;
          const followed = boards.map((board) =>
            board.status === "rejected"
              ? null
              : board.value.filter((game) => teams.some((team) => involvesTeam(game, team))),
          );
          plan.read(
            now,
            all,
            followed.map((games, i) => [
              keys[i],
              games?.filter((game) => game.state !== "post").map((game) => game.startMs) ?? null,
            ]),
          );
          const told = readCloseGames();
          const close = closeGamesToTell(
            followed.flatMap((games) => games ?? []),
            teams,
            told,
          );
          if (close.length) await tellCloseGames(close, told);
        });
      } catch {
        /* The next tick tries again. */
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), CLOSE_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [on, leagues]);
}

export function startsIn(startMs: number, now = Date.now()): string {
  const minutes = Math.ceil((startMs - now) / 60_000);
  return minutes > 0 ? t("Starts in {n} minutes", { n: minutes }) : t("Starting now");
}

/** Announces each followed Twitch channel once when it comes on air. */
export function useLiveAlerts(allowed: boolean): void {
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    let busy = false;
    const tick = async () => {
      if (busy || !readLiveAlerts().followed.length) return;
      busy = true;
      try {
        await alone("harbor-sports-live-alerts", async () => {
          const live = await fetchLiveChannels(
            readLiveAlerts().followed.map((item) => item.login),
            AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
          );
          if (controller.signal.aborted || !live.size) return;
          const { announce, seen } = liveAlertStep(readLiveAlerts(), live);
          for (const channel of announce)
            await sendSportsAlert({
              title: t("{name} is live", { name: channel.name }),
              body: `twitch.tv/${channel.login}`,
            });
          recordSeenLive(seen);
        });
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), LIVE_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [allowed]);
}

/**
 * Reads the boards the reminded games are on, and the coming games for those no longer there or only
 * there as postponed, so a moved or called off game is known before its reminder goes out.
 */
export async function checkReminders(
  reminders: SportsReminder[],
  signal: AbortSignal,
): Promise<void> {
  const [{ fetchHubSlice, dayStamp, gameBoard, hubLeague }, esports, { esportsSportsGame }] =
    await Promise.all([
      import("@/lib/sports/hub-data"),
      import("@/lib/sports/esports-feeds"),
      import("@/lib/sports/esports-sports-game"),
    ]);
  const read = async (asked: Promise<SportsGame[]>[], off: SportsGame[] = []) => {
    const answers = await Promise.allSettled(asked);
    signal.throwIfAborted();
    const lists = answers.flatMap((answer) =>
      answer.status === "fulfilled" ? [answer.value] : [],
    );
    const postponed = [...off, ...lists.flat().filter((game) => game.postponed)];
    // The coming games may be an older list, which still has a postponed game at an old start: an
    // earlier one counts only in a list that has the game as postponed too.
    const isOld = (game: SportsGame, list: SportsGame[]) => {
      const same = (one: SportsGame) => gameKey(one) === gameKey(game);
      return (
        !game.postponed &&
        postponed.some((one) => same(one) && game.startMs <= one.startMs) &&
        !list.some((one) => one.postponed && same(one))
      );
    };
    const games = [...off, ...lists.flatMap((list) => list.filter((game) => !isOld(game, list)))];
    syncSportsReminders(games);
    return games;
  };
  const boards = new Set<string>();
  const feeds = new Set<EsportsGameId>();
  for (const { league: tag, startMs } of reminders) {
    const feed = ESPORTS_TAGS[tag];
    const league = hubLeague(tag);
    if (feed) feeds.add(feed);
    else if (league) boards.add(gameBoard(league, startMs));
  }
  const games = await read([
    ...[...boards].map((key) => fetchHubSlice(key, signal)),
    ...[...feeds].map((game) =>
      esports
        .fetchEsportsFeed(game, { signal })
        .then((feed) => feed.matches.map(esportsSportsGame)),
    ),
  ]);
  const today = dayStamp(new Date());
  const later = new Set<string>();
  const off: SportsGame[] = [];
  for (const reminder of reminders) {
    const league = ESPORTS_TAGS[reminder.league] ? undefined : hubLeague(reminder.league);
    const game = remindedGame(reminder, games);
    if (!league || (game && !game.postponed)) continue;
    if (game) off.push(game);
    later.add(`${league.key}@${today}@upcoming`);
  }
  if (later.size)
    await read(
      [...later].map((key) => fetchHubSlice(key, signal)),
      off,
    );
}

/** The games someone asked about by name, as far as a reminder describes them. */
function remindedGames(): { id: string; tag: string; startMs: number; before?: number[] }[] {
  return readSportsReminders()
    .filter((reminder) => !reminder.awaitingStartTime)
    .map(({ id, league, startMs, before }) => ({ id, tag: league, startMs, before }));
}

export function newsAlert(news: ScoreNews, hidden: boolean): SportsAlert {
  const { kind, changed } = news;
  const game = hidden ? coverScore(news.game) : news.game;
  const shown = !hidden && kind !== "start";
  const side = (key: "away" | "home") => ({
    name: game[key].name,
    logo: game[key].logo,
    score: shown ? game[key].score : "",
    changed: changed.includes(key),
  });
  const sides = [side("away"), side("home")];
  // The order of a race is hidden with its names, so the news goes by the event.
  const named = sides.some((one) => one.name);
  return {
    title: named
      ? sides.map((one) => [one.name, one.score].filter(Boolean).join(" ")).join(" · ")
      : game.context?.name || game.league,
    body: [kind === "start" ? t("Started") : kind === "end" ? t("Final") : game.detail, game.league]
      .filter(Boolean)
      .join(" · "),
    ...(named ? { sides } : {}),
  };
}

/**
 * The start, each score and the result of every followed game. Nothing is fetched while none of them
 * is being played, and then only the leagues they are in.
 */
export function useScoreAlerts(allowed: boolean): void {
  const { settings } = useSettings();
  const on = allowed && settings.sportsScoreAlerts;
  const leagues = settings.sportsLeagues.join(",");
  useEffect(() => {
    if (!on) return;
    const controller = new AbortController();
    const known: KnownScores = new Map();
    const tracked = new Map<string, SportsGame>();
    let busy = false;
    let askedAt = 0;
    const tick = async () => {
      if (busy) return;
      if (document.visibilityState === "hidden") {
        // A TV that shows another app has no use for the news. Timers are not exact, hence the 5 s.
        if (isAndroidTv() || Date.now() - askedAt < HIDDEN_SCORE_MS - 5_000) return;
      }
      busy = true;
      askedAt = Date.now();
      try {
        const now = Date.now();
        for (const game of await followedSchedule(leagues)) {
          const key = gameKey(game);
          // Seen before it began, so its start is news too. One already on is noted with its score first.
          if (!known.has(key) && game.state === "pre" && game.startMs > now)
            known.set(key, { state: "pre", home: "", away: "" });
          tracked.set(key, game);
        }
        const playing = [...tracked.values()].filter((game) => mayBePlaying(game, known, now));
        const asked = remindedGames().filter((one) => {
          const game = remindedGame(one, [...tracked.values()]);
          return game
            ? !playing.includes(game) && mayBePlaying(game, known, now)
            : one.startMs <= now && now < one.startMs + 8 * 3_600_000;
        });
        if (!playing.length && !asked.length) return;
        const [{ fetchHubSlice, gameBoard, hubLeague }, esports, { esportsSportsGame }] =
          await Promise.all([
            import("@/lib/sports/hub-data"),
            import("@/lib/sports/esports-feeds"),
            import("@/lib/sports/esports-sports-game"),
          ]);
        const slices = new Set<string>();
        const feeds = new Set<EsportsGameId>();
        for (const { tag, startMs } of [
          ...playing.map((game) => ({ tag: game.league, startMs: game.startMs })),
          ...asked,
        ]) {
          const feed = ESPORTS_TAGS[tag];
          const league = hubLeague(tag);
          if (feed) feeds.add(feed);
          else if (league) slices.add(gameBoard(league, startMs));
        }
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
        const answers = await Promise.allSettled([
          ...[...slices].map((key) => fetchHubSlice(key, signal)),
          ...[...feeds].map((game) =>
            esports
              .fetchEsportsFeed(game, { signal })
              .then((feed) => feed.matches.map(esportsSportsGame)),
          ),
        ]);
        if (controller.signal.aborted) return;
        const wanted = new Set(playing.map(gameKey));
        const found = answers.flatMap((answer) =>
          answer.status === "fulfilled" ? answer.value : [],
        );
        const named = new Set(asked.map((one) => remindedGame(one, found)));
        const games = found.filter((game) => wanted.has(gameKey(game)) || named.has(game));
        for (const game of games) tracked.set(gameKey(game), game);
        for (const news of scoreNews(
          known,
          games,
          (game) => hubLeague(game.league)?.group ?? "esports",
        ))
          await sendSportsAlert(newsAlert(news, scoresAreHidden()));
      } catch {
        /* The next tick tries again. */
      } finally {
        busy = false;
      }
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    whileFirst("harbor-sports-scores", controller.signal, () => {
      void tick();
      timer = setInterval(() => void tick(), SCORE_MS);
    });
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [on, leagues]);
}

const ESPORTS_TAGS: Record<string, EsportsGameId> = {
  DOTA2: "dota2",
  LOL: "lol",
  VALORANT: "valorant",
  CS2: "cs2",
  RLCS: "rocketleague",
  R6: "r6",
  OWCS: "overwatch",
  CDL: "cod",
};
