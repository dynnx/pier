import { restoredAt } from "@/lib/tv-link/cleared";
import { rosterProfileIds, stremioAccountId, stremioAccountOf } from "@/lib/stremio-session";
import { LISTED, noteStillOn } from "@/lib/taken-off";

// Which titles each Stremio account had on its list at its last answer. Only a title that was on
// it and is now marked as removed was taken off by the person, with another app. The marks alone
// don't say that: a title that was only watched carries the same ones. Nor does a title that is
// missing, an empty answer, another account or a first look.
// Kept beside every watchlist, since each profile has its own and hears of it by itself.

/** Clocks differ a little. A time further ahead than this says nothing. */
const AHEAD_MS = 5 * 60_000;

/** `at`: Stremio's own time of the title. `since`: when it was last known to be on the list. */
type Known = Record<string, [at: number, since: number]>;
type Answered = {
  _id: string;
  removed?: boolean;
  temp?: boolean;
  _mtime?: unknown;
  state?: { video_id?: unknown } | null;
};
/**
 * `at` is null when Stremio gives no time for it that can be used. `listed`: the time it had when
 * it was last known to be on the list.
 */
export type StremioRemoval = { id: string; at: number | null; since: number; listed: number };

/**
 * An anime entry under the wrong id, as `anime-cw-repair` takes them off the account. That mends
 * Continue Watching and is nobody's choice.
 */
const isWrongAnime = ({ _id, state }: Answered): boolean =>
  /^tt\d+$/.test(_id) && /^(kitsu|mal|anilist|anidb):/.test(String(state?.video_id ?? ""));

/** Taken off by this device itself, with the moment. An answer asked for before that is old. */
const ownRemovals = new Map<string, number>();

function read(key: string): Record<string, Known> {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return held && typeof held === "object" && !Array.isArray(held)
      ? (held as Record<string, Known>)
      : {};
  } catch {
    return {};
  }
}

function save(key: string, all: Record<string, Known>): void {
  try {
    localStorage.setItem(key, JSON.stringify(all));
  } catch {
    // An old list would call things removals that aren't. Without one nothing is.
    localStorage.removeItem(key);
  }
}

function timeOf(item: Answered): number {
  const at = typeof item._mtime === "string" ? Date.parse(item._mtime) : Number(item._mtime);
  return Number.isFinite(at) && at > 0 ? at : 0;
}

/** Changes what is known of one title for every list that knows this account. */
function each(authKey: string, change: (known: Known) => void): void {
  const account = stremioAccountId(authKey);
  const keys = Array.from({ length: localStorage.length }, (_, n) => localStorage.key(n));
  for (const key of keys) {
    if (!key || !key.startsWith(LISTED)) continue;
    const all = read(key);
    if (!all[account]) continue;
    change(all[account]);
    save(key, all);
  }
}

/** Stremio took a write that has this title on the list, which says as much as an answer. */
export function noteStremioListed(authKey: string, item: Answered): void {
  if (item.removed !== false || item.temp !== false) return;
  each(authKey, (known) => {
    known[item._id] = [timeOf(item), Date.now()];
  });
}

/** What an account (`stremioAccountId`) had on its list at its last answer to the watchlist in `store`. */
export const listedBy = (store: string, account: string): Set<string> =>
  new Set(Object.keys(read(LISTED + store)[account] ?? {}));

/** The watchlists of the profiles that are signed in to this account, as `watchlist` keeps them. */
function ownLists(authKey: string): string[] {
  const account = stremioAccountId(authKey);
  const lists = rosterProfileIds().filter((id) => {
    const held = stremioAccountOf(id);
    return !!held && stremioAccountId(held.authKey) === account;
  });
  return lists.map((id) => `harbor.watchlist.v1.${id}`);
}

/** Every name under which a list has this title. */
function namesIn(list: string, id: string): string[] {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(list) ?? "[]");
    if (!Array.isArray(held)) return [];
    return held.flatMap((entry: string | { id?: unknown; imdbId?: unknown } | null) => {
      if (typeof entry === "string") return entry === id ? [entry] : [];
      const own = entry && (entry.id === id || entry.imdbId === id) ? entry.id : null;
      return typeof own === "string" ? [own] : [];
    });
  } catch {
    return [];
  }
}

/**
 * For a removal this device sends itself. What that means for its own lists is done already. What
 * is still on them stays there, and the other devices are told so: for them the mark at Stremio
 * looks as if the person took it off everywhere.
 */
export async function takenOffFromHere<T>(
  authKey: string,
  id: string,
  write: () => Promise<T>,
): Promise<T> {
  const forget = () => {
    ownRemovals.set(`${stremioAccountId(authKey)} ${id}`, Date.now());
    each(authKey, (known) => delete known[id]);
  };
  forget();
  try {
    return await write();
  } finally {
    // Also when no answer came: it may have arrived all the same.
    forget();
    // Just after the time that write carries.
    for (const list of ownLists(authKey)) noteStillOn(list, namesIn(list, id), Date.now() + 1);
  }
}

/**
 * Takes in a whole answer that was asked for at `asked`, for the watchlist kept in `store`, and
 * gives what the person took off with another app since the answer before it.
 */
export function stremioRemovals(
  store: string,
  authKey: string,
  items: readonly Answered[],
  asked: number,
): StremioRemoval[] {
  if (items.length === 0) return [];
  const account = stremioAccountId(authKey);
  const all = read(LISTED + store);
  const before = all[account] ?? {};
  const next: Known = {};
  const out: StremioRemoval[] = [];
  const restored = restoredAt();
  for (const item of items) {
    const id = item._id;
    const known = before[id];
    // Newer than this answer.
    if (known && known[1] > asked) {
      next[id] = known;
      continue;
    }
    if ((ownRemovals.get(`${account} ${id}`) ?? 0) >= asked) continue;
    const at = timeOf(item);
    if (!item.removed) {
      if (!item.temp) next[id] = [at, asked];
      continue;
    }
    // A backup put things on the list since: what Stremio says of before that is over.
    if (!known || known[1] <= restored || isWrongAnime(item)) continue;
    const usable = at > 0 && at <= Date.now() + AHEAD_MS;
    if (usable && at <= known[0]) continue;
    out.push({
      id,
      at: usable ? Math.min(at, Date.now()) : null,
      since: known[1],
      listed: known[0],
    });
  }
  save(LISTED + store, { ...all, [account]: next });
  return out;
}
