import type { LeagueDef, SportsGame } from "./espn-types";
import { createEventChannelMatcher } from "./event-match";
import { dayStamp, fetchHubSlice, HUB_LEAGUES } from "./hub-data";
import { LONGEST_GAME_MS } from "./match-rewind";
import { normalizeSportsSearch } from "./search-text";
import { readSportsSlice } from "./slice-storage";

/** "Reds v Blues", "Reds - Blues", "Reds @ Blues": without two sides nothing is asked. */
const PAIR = /\S\s+(?:vs?\.?|@|x|-|–|—)\s+\S/i;
const GROUPS = new Set(["soccer", "football", "basketball", "hockey", "baseball", "aussie"]);
/** Asked in this order when the title does not name its competition. */
const USUAL = ["SOCCER_ALL", "NFL", "NBA", "NHL", "MLB", "NCAAF", "WNBA"];
const MOST_BOARDS = 8;

const known = new Map<string, Promise<SportsGame | null>>();

function leaguesIn(title: string): LeagueDef[] {
  const words = ` ${normalizeSportsSearch(title)} `;
  return HUB_LEAGUES.filter(
    (league) =>
      GROUPS.has(league.group) &&
      /^[a-z-]+\/[a-z0-9._-]+$/.test(league.path) &&
      [league.labelEn, league.tag]
        .map(normalizeSportsSearch)
        .some((name) => name.length > 2 && words.includes(` ${name} `)),
  ).slice(0, 2);
}

/**
 * The game a recording or an old programme shows, by its title and the time it ran. Only a clear
 * answer counts: marks of another game would be worse than none.
 */
export function findMatch(
  video: { title: string; startMs: number; endMs: number },
  slice: (key: string, signal: AbortSignal) => Promise<SportsGame[]> = fetchHubSlice,
): Promise<SportsGame | null> {
  if (!PAIR.test(video.title)) return Promise.resolve(null);
  const id = `${video.title}@${video.startMs}`;
  const held = known.get(id);
  if (held) return held;
  const task = look(video, slice);
  known.set(id, task);
  // Without an answer (no internet) it is asked again next time.
  task.catch(() => known.delete(id));
  if (known.size > 50) known.delete(known.keys().next().value!);
  return task;
}

type Slice = (key: string, signal: AbortSignal) => Promise<SportsGame[]>;
const answers = new WeakMap<Slice, Map<string, Promise<SportsGame[]>>>();

/** One question per board for every title: a list of recordings is mostly of the same few days. */
function board(key: string, slice: Slice, signal: AbortSignal): Promise<SportsGame[]> {
  const asked = answers.get(slice) ?? new Map<string, Promise<SportsGame[]>>();
  answers.set(slice, asked);
  const held = asked.get(key);
  if (held) return held;
  const task = slice(key, signal);
  asked.set(key, task);
  task.catch(() => asked.delete(key));
  if (asked.size > 40) asked.delete(asked.keys().next().value!);
  return task;
}

async function look(
  { title, startMs, endMs }: { title: string; startMs: number; endMs: number },
  slice: (key: string, signal: AbortSignal) => Promise<SportsGame[]>,
): Promise<SportsGame | null> {
  const named = leaguesIn(title).map((league) => league.key);
  const days = [
    ...new Set([dayStamp(new Date(startMs)), dayStamp(new Date(startMs - 4 * 3600_000))]),
  ];
  const boards = (named.length ? named : USUAL)
    // Every competition on the day itself before any on the day before.
    .map((league) => (day: string) => `${league}@${day}@day`);
  const keys = days.flatMap((day) => boards.map((key) => key(day))).slice(0, MOST_BOARDS);
  const signal = AbortSignal.timeout(20_000);
  let failed: unknown = null;
  for (const key of keys) {
    let games: SportsGame[];
    try {
      const kept = readSportsSlice(key);
      games = kept?.games.length ? kept.games : await board(key, slice, signal);
    } catch (reason) {
      failed = reason;
      continue;
    }
    const fits = games.filter((game) => {
      if (game.dateOnly || game.calledOff || !game.away.name) return false;
      if (game.startMs > endMs || startMs > game.startMs + LONGEST_GAME_MS) return false;
      const found = createEventChannelMatcher(game)(title);
      return found.both && !found.conflict;
    });
    if (fits.length > 1) return null;
    if (fits.length === 1) return fits[0];
  }
  if (failed) throw failed;
  return null;
}
