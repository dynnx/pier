import { markFiller } from "./anime-filler-marks";
import { animeKitsuMeta } from "./providers/anime-kitsu-addon";
import { buildKitsuEpisodes, mergeAniZipEpisodes } from "./providers/anime-episode-build";
import { animeMappingByKitsu, kitsuToMal } from "./providers/anime-mapping";
import { kitsuEpisodes } from "./providers/kitsu";
import { resolveAnimeIdentity } from "./streams/anime-identity";
import type { PlayEpisode } from "./view";

/**
 * Filler for episodes known only as a season and a number (the player's lists), from the same list
 * and the same rule as the anime page. The rule needs the whole season of the anime, so that is
 * marked first and each episode is looked up in it by its own number there.
 */
export type EpisodeFiller = "filler" | "mixed";

type Place = { mark: EpisodeFiller | null; days: Array<string | null> };
type Entry = Map<number, Place>;

const DAY = 24 * 60 * 60 * 1000;
const KEEP_MARKED_MS = 30 * 60 * 1000;
// Without a mark it may have been the internet, so it is asked again soon. The lists are kept below.
const KEEP_BARE_MS = 60 * 1000;
const entries = new Map<number, { entry: Promise<Entry>; until: number }>();

async function markEntry(kitsuId: number): Promise<Entry> {
  const [addon, own, aniZip, malId] = await Promise.all([
    animeKitsuMeta(`kitsu:${kitsuId}`).catch(() => null),
    kitsuEpisodes(kitsuId, 100).catch(() => []),
    animeMappingByKitsu(kitsuId).catch(() => null),
    kitsuToMal(kitsuId).catch(() => null),
  ]);
  const episodes = buildKitsuEpisodes(addon, own).map((ep) => ({ ...ep }));
  const firstDays = episodes.map((ep) => ep.airdate);
  mergeAniZipEpisodes(episodes, aniZip);
  await markFiller(episodes, malId);
  const entry: Entry = new Map();
  episodes.forEach((ep, i) => {
    if (ep.seasonNumber === 0) return;
    const mark = ep.filler ? "filler" : ep.fillerMixed ? "mixed" : null;
    entry.set(ep.number, { mark, days: [firstDays[i], ep.airdate] });
  });
  return entry;
}

function markedEntry(kitsuId: number): Promise<Entry> {
  const kept = entries.get(kitsuId);
  if (kept && kept.until > Date.now()) return kept.entry;
  const slot = {
    until: Infinity,
    entry: markEntry(kitsuId).catch((): Entry => new Map()),
  };
  entries.set(kitsuId, slot);
  void slot.entry.then((entry) => {
    const marked = [...entry.values()].some((place) => place.mark);
    slot.until = Date.now() + (marked ? KEEP_MARKED_MS : KEEP_BARE_MS);
  });
  return slot.entry;
}

/** Shown on the same day, give or take the time zones and a late listing. Null: not known. */
function sameDay(airDate: string | undefined, days: Array<string | null>): boolean | null {
  const day = Date.parse(airDate ?? "");
  const known = days.map((d) => Date.parse(d ?? "")).filter((d) => !Number.isNaN(d));
  if (Number.isNaN(day) || known.length === 0) return null;
  return known.some((d) => Math.abs(d - day) <= 4 * DAY);
}

/**
 * The marks of these episodes, by their place in the list. An episode that carries its own place in
 * the anime is taken at its word unless the day says otherwise. One that only has the season of
 * another numbering must have been shown on the same day as well: a wrong mark is worse than none.
 */
export async function fillerOf(
  metaId: string,
  episodes: PlayEpisode[],
): Promise<Map<number, EpisodeFiller>> {
  const marks = new Map<number, EpisodeFiller>();
  let missed = 0;
  for (const [i, ep] of episodes.entries()) {
    if (ep.season < 1 || ep.imdbSeason === 0) continue;
    const own = /^kitsu:(\d+):(\d+)$/.exec(ep.kitsuStreamId ?? "");
    let kitsuId = own ? Number(own[1]) : null;
    let number = own ? Number(own[2]) : null;
    if (!own) {
      // Not this anime, or not on the lists: the rest of the season won't be either.
      if (missed >= 3 || !ep.airDate) continue;
      const found = await resolveAnimeIdentity(metaId, ep.imdbId ?? null, ep).catch(() => null);
      missed = found ? 0 : missed + 1;
      kitsuId = found?.kitsuId ?? null;
      number = found?.number ?? null;
    }
    if (kitsuId == null || number == null) continue;
    const place = (await markedEntry(kitsuId)).get(number);
    if (!place?.mark) continue;
    const same = sameDay(ep.airDate, place.days);
    if (own ? same !== false : same) marks.set(i, place.mark);
  }
  return marks;
}
