import type { Meta } from "@/lib/cinemeta";
import { isUpcomingDate } from "@/lib/dates";
import type { FranchiseEntry } from "@/lib/providers/anime-detail";

export type WatchStep = {
  meta: Meta;
  kind: "season" | "film" | "extra";
  /** What the source calls an extra: OVA, ONA, special. */
  format?: string;
  year?: number;
  /** How many it has, where that is known. */
  episodes?: number;
  /** How many episodes came before it, counted from each earlier season on. */
  before?: number[];
  here: boolean;
  upcoming: boolean;
};

const EXTRAS = new Set(["ova", "ona", "special", "music", "tv_short"]);

type Dated = { step: WatchStep; date: string };

/** What is out by its day, then what is announced. No day known goes to the end of its part. */
function byRelease(steps: Dated[]): WatchStep[] {
  const seen = new Set<string>();
  const once = steps.filter(({ step }) => !seen.has(step.meta.id) && seen.add(step.meta.id));
  if (once.length < 2) return [];
  return once
    .sort(
      (a, b) =>
        Number(a.step.upcoming) - Number(b.step.upcoming) ||
        (a.date || "9999").localeCompare(b.date || "9999"),
    )
    .map(({ step }) => step);
}

/** An anime with everything that goes with it. 18+ parts stay out while those are hidden. */
export function animeSteps(
  franchise: FranchiseEntry[],
  currentId: string,
  hideAdult: boolean,
): WatchStep[] {
  const named = franchise.some((f) => f.meta.id === currentId);
  const steps = byRelease(
    franchise.flatMap((f) => {
      const here = named ? f.meta.id === currentId : f.isCurrent;
      if (hideAdult && f.meta.adult && !here) return [];
      const format = (f.subtype ?? "").toLowerCase();
      const film = f.meta.type === "movie" || format === "movie";
      return [
        {
          date: f.startDate ?? (f.year ? String(f.year) : ""),
          step: {
            meta: f.meta,
            kind: film ? "film" : EXTRAS.has(format) ? "extra" : "season",
            format,
            year: f.year || undefined,
            episodes: f.episodeCount || undefined,
            here,
            upcoming: f.isUpcoming,
          },
        } satisfies Dated,
      ];
    }),
  );
  let before: number[] = [];
  for (const step of steps) {
    if (step.kind !== "season") continue;
    step.before = before;
    const { episodes } = step;
    before = episodes ? [episodes, ...before.map((n) => n + episodes)] : [];
  }
  return steps;
}

/** The films of a collection. `currentIds` are all the ids the open film goes by. */
export function filmSteps(parts: Meta[], currentIds: string[], hideAdult: boolean): WatchStep[] {
  return byRelease(
    parts.flatMap((meta) => {
      const here = currentIds.includes(meta.id);
      if (hideAdult && meta.adult && !here) return [];
      return [
        {
          date: meta.releaseDate ?? "",
          step: {
            meta,
            kind: "film",
            year: Number(meta.releaseDate?.slice(0, 4)) || undefined,
            here,
            upcoming: !meta.releaseDate || isUpcomingDate(meta.releaseDate),
          },
        } satisfies Dated,
      ];
    }),
  );
}

export type StoryDay = { year: number | null; month: number | null; day: number | null } | null;

/** Whether `a` surely came out after `b`. A year alone says nothing about the months of that year. */
function later(a: StoryDay | undefined, b: StoryDay | undefined): boolean {
  for (const part of ["year", "month", "day"] as const) {
    const x = a?.[part];
    const y = b?.[part];
    if (!x || !y) return false;
    if (x !== y) return x > y;
  }
  return false;
}

/**
 * The order the story happens in, from links "this one, then that one". Only where the links leave
 * no choice, and only where it isn't the order the parts came out in anyway.
 */
export function storyOf(
  links: ReadonlyArray<readonly [number, number]>,
  days: ReadonlyMap<number, StoryDay>,
): number[] | null {
  const next = new Map<number, Set<number>>();
  const before = new Map<number, number>();
  for (const [a, b] of links) {
    if (a === b) return null;
    if (!next.has(a)) next.set(a, new Set());
    if (!before.has(a)) before.set(a, 0);
    if (next.get(a)!.has(b)) continue;
    next.get(a)!.add(b);
    before.set(b, (before.get(b) ?? 0) + 1);
  }
  const order: number[] = [];
  let ready = [...before].filter(([, n]) => n === 0).map(([id]) => id);
  while (ready.length) {
    if (ready.length > 1) return null;
    const [id] = ready;
    order.push(id);
    ready = [];
    for (const then of next.get(id) ?? []) {
      const left = before.get(then)! - 1;
      before.set(then, left);
      if (left === 0) ready.push(then);
    }
  }
  if (order.length < 2 || order.length !== before.size) return null;
  const differs = order.some((a, i) =>
    order.slice(i + 1).some((b) => later(days.get(a), days.get(b))),
  );
  return differs ? order : null;
}

/** The steps in the order of the story, and those the story gives no place. */
export function inStoryOrder(
  steps: WatchStep[],
  story: string[],
): { story: WatchStep[]; apart: WatchStep[] } {
  const byId = new Map(steps.map((step) => [step.meta.id, step]));
  return {
    story: story.flatMap((id) => byId.get(id) ?? []),
    apart: steps.filter((step) => !story.includes(step.meta.id)),
  };
}

/** Every id the open title has. On an anime page `detail.id` is Kitsu's number, never TMDB's. */
export function idsOfOpenTitle(
  id: string,
  detail: { id: number | string; imdbId?: string | null } | null | undefined,
  isAnime: boolean,
): string[] {
  return [id, detail?.imdbId, detail && !isAnime && `tmdb:movie:${detail.id}`].filter(
    (one): one is string => !!one,
  );
}
