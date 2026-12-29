import { externalToKitsu, kitsuToAnilist } from "@/lib/providers/anime-mapping";
import { storyOf, type StoryDay } from "@/lib/watch-order";
import { anilistFranchise, animeRelationsUnavailable, knownRelations } from "./relations";

/**
 * The parts in the order their story happens, as Pier's own ids, or null where AniList doesn't say
 * or it is simply the order they came out in. Asks nothing that the season list didn't ask before.
 */
export async function animeStory(kitsuId: number): Promise<string[] | null> {
  const root = await kitsuToAnilist(kitsuId).catch(() => null);
  if (!root) return null;
  const parts = new Set([root, ...(await anilistFranchise(kitsuId)).map((node) => node.id)]);
  const links: [number, number][] = [];
  const days = new Map<number, StoryDay>();
  for (const id of parts) {
    // One part that nobody asked about may be the one that makes it another order.
    const known = animeRelationsUnavailable(id) ? null : knownRelations(id);
    if (!known) return null;
    for (const { relationType, node } of known) {
      if (!node || !parts.has(node.id)) continue;
      days.set(node.id, node.startDate);
      if (relationType === "SEQUEL") links.push([id, node.id]);
      if (relationType === "PREQUEL") links.push([node.id, id]);
    }
  }
  const order = storyOf(links, days);
  if (!order) return null;
  const ids = await Promise.all(
    order.map((id) => (id === root ? kitsuId : externalToKitsu("anilist", id).catch(() => null))),
  );
  return ids.map((id, i) => (id === null ? `anilist:${order[i]}` : `kitsu:${id}`));
}
