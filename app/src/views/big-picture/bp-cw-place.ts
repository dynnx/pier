import { episodeFromVideoId, isAnimeCwItem, type LibraryItem } from "@/lib/stremio";

type At = { season: number; episode: number };

function named(item: LibraryItem): At | null {
  const s = item.state?.season ?? 0;
  const e = item.state?.episode ?? 0;
  const at = e > 0 ? { season: s, episode: e } : episodeFromVideoId(item.state?.video_id ?? "");
  if (!at || at.season <= 0 || at.episode <= 0) return null;
  return { season: at.season, episode: at.episode };
}

type BpCwResume = { resumeAt: { season: number; episode: number } | null };

// One-press resume needs POSITIVE evidence that this card can name what it would
// play. A card advanced to a later episode or waiting on an airdate names
// something it must not auto-play, so both fall through to the detail page.
// The previous gate also relied on useMobileCw never setting either field,
// which stopped being true once the row ran the advance pipeline. Losing the
// resulting race in BpDetail autoplays the premiere and writes it over the real
// resume point in Stremio cloud. Absence of a warning flag is not evidence, so
// this asks what the item positively knows instead.
export function bpCwResume(item: LibraryItem): BpCwResume | null {
  if (!((item.state?.duration ?? 0) > 0 && (item.state?.timeOffset ?? 0) > 0)) return null;
  if (item.upNext === true) return null;
  if ((item as unknown as Record<string, unknown>).waitingForAir === true) return null;
  if (item.type === "movie") return { resumeAt: null };
  // Anime CW ids carry absolute numbering that does not map onto season and
  // episode, and BpDetail's own anime.resume already owns that resolution.
  if (isAnimeCwItem(item)) return null;
  const resumeAt = named(item);
  return resumeAt && { resumeAt };
}

/** The next episode a card names, for the title page to go on with. */
export function bpCwNext(item: LibraryItem): { season: number; episode: number } | null {
  if (item.upNext !== true || isAnimeCwItem(item)) return null;
  if ((item as unknown as Record<string, unknown>).waitingForAir === true) return null;
  return named(item);
}

/** The episode Play means on a Continue Watching card, if the card can name one. */
export function bpCwPlayAt(item: LibraryItem | null): At | null {
  return item && (bpCwResume(item)?.resumeAt ?? bpCwNext(item));
}
