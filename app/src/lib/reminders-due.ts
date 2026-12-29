import { localDate } from "@/lib/dates";

type Episode = { season: number; episode: number; airDate?: string | null };
type Checked = { seenKeys?: string[]; createdAt: number; lastNotifiedAt: number };

const HOUR = 60 * 60_000;
/** Lists put an episode in up to a day and a half late. */
const LATE_MS = 36 * HOUR;
/** Older than this is no news any more, however long Pier was closed. */
const LONGEST_MS = 14 * 24 * HOUR;

const keyOf = (e: Episode) => `${e.season}x${e.episode}`;

/** What came out since a reminder was last looked at, and what to remember about it. */
export function dueEpisodes<T extends Episode>(entry: Checked, episodes: T[], now: number) {
  const aired = episodes
    .map((episode) => ({
      episode,
      at: episode.airDate ? localDate(episode.airDate).getTime() : NaN,
    }))
    .filter((e) => Number.isFinite(e.at) && e.at <= now)
    .sort((a, b) => a.at - b.at);
  const airedKeys = aired.map((e) => keyOf(e.episode));
  const seen = new Set(entry.seenKeys);
  // A time that lies ahead was written while the clock was fast, and says nothing.
  const past = (at: number) => (Number.isFinite(at) && at <= now ? at : -Infinity);
  const from = Math.max(
    now - LONGEST_MS,
    past(entry.lastNotifiedAt) - LATE_MS,
    past(entry.createdAt),
  );
  const fresh = entry.seenKeys
    ? aired.filter((e) => !seen.has(keyOf(e.episode)) && e.at > from).map((e) => e.episode)
    : [];
  const lastSeason = Math.max(
    0,
    ...aired.filter((e) => seen.has(keyOf(e.episode))).map((e) => e.episode.season),
  );
  const current = new Set(airedKeys);
  return {
    fresh,
    premiere: fresh.find((e) => e.season > lastSeason),
    // Newest last: a long list is cut at the front.
    seenKeys: [...(entry.seenKeys ?? []).filter((key) => !current.has(key)), ...airedKeys],
  };
}
