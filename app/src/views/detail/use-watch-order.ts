import { useEffect, useMemo, useState } from "react";
import { adultContentHidden } from "@/lib/addons-store/adult-filter";
import { animeStory } from "@/lib/anilist/story";
import { useT } from "@/lib/i18n";
import type { FranchiseEntry } from "@/lib/providers/anime-detail";
import { parseKitsuId } from "@/lib/providers/kitsu";
import { useTmdbImdbId } from "@/lib/providers/tmdb/tmdb-imdb-resolve";
import { animeSteps, type WatchStep } from "@/lib/watch-order";
import { stepSeen } from "@/lib/watch-order-seen";

/** Every part of an anime by release, and the order of the story where that is another one. */
export function useAnimeWatchOrder(
  franchise: FranchiseEntry[],
  currentId: string,
): { steps: WatchStep[]; story: string[] | null } {
  const steps = useMemo(
    () => animeSteps(franchise, currentId, adultContentHidden()),
    [franchise, currentId],
  );
  const [story, setStory] = useState<string[] | null>(null);
  const kitsuId = parseKitsuId(currentId);
  const many = steps.length > 1;
  useEffect(() => {
    setStory(null);
    if (kitsuId === null || !many) return;
    let gone = false;
    void animeStory(kitsuId)
      .catch(() => null)
      .then((found) => !gone && setStory(found));
    return () => {
      gone = true;
    };
  }, [kitsuId, many]);
  return { steps, story };
}

/** What stands under a part, and whether all of it was seen. */
export function useStepWords(
  step: WatchStep,
  otherIds: string[] | undefined,
  version: string,
): { facts: string; state: string[]; all: boolean } {
  const t = useT();
  const { meta, kind, episodes, here } = step;
  const film = kind === "film";
  const imdbId = useTmdbImdbId(film ? meta.id : undefined);
  const ids = (otherIds ?? []).concat(imdbId ?? []).join();
  const { seen, all } = useMemo(
    () => stepSeen(step, film && ids ? ids.split(",") : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [step, film, ids, version],
  );
  const facts = [
    film
      ? t("Movie")
      : kind === "extra"
        ? step.format === "special"
          ? t("Special")
          : step.format?.replace("_", " ").toUpperCase()
        : episodes && t(episodes === 1 ? "{n} episode" : "{n} episodes", { n: episodes }),
    step.upcoming ? t("Not out yet") : step.year,
  ]
    .filter(Boolean)
    .join(" · ");
  const state = [
    here && t("You are here"),
    !all && seen > 0 && episodes && t("{n} of {total} seen", { n: seen, total: episodes }),
  ].filter((line) => typeof line === "string");
  return { facts, state, all };
}
