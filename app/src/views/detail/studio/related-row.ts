import type { Meta } from "@/lib/cinemeta";
import { loadDetailCustomization } from "@/lib/detail-customization";

/**
 * What a film's row holds in full screen, and which part of the page that is (it is not shown a
 * second time below). A part the user has hidden stays hidden. Null means no row; while the title
 * still loads the row keeps its place, so the picture and the buttons don't jump.
 */
export function pickRelatedRow(
  parts: Array<[key: string, items: Meta[] | undefined]>,
  loading: boolean,
): { key?: string; items: Meta[] } | null {
  const { hidden } = loadDetailCustomization();
  const found = parts.find(([key, items]) => !hidden.includes(key) && !!items?.length);
  if (found) return { key: found[0], items: found[1]! };
  return loading ? { items: [] } : null;
}

/**
 * Whether full screen has an episode row, and with it an "Episodes" tab. While the title still loads
 * it keeps the place. A show that is only announced has seasons, but nothing in them.
 */
export function hasEpisodes(found: {
  loading: boolean;
  anime: number;
  franchise: number;
  seasons: Array<{ episodeCount?: number }>;
  videos: number;
}): boolean {
  return (
    found.loading ||
    found.anime > 1 ||
    found.franchise > 1 ||
    found.videos > 0 ||
    found.seasons.some((season) => season.episodeCount !== 0)
  );
}
