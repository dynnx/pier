import { edited, lookUp, titlesMark, type LookUp, type Title } from "./build";
import {
  MAX_TITLES,
  type OwnChannel,
  type OwnItem,
  type OwnOrder,
  type OwnSource,
} from "./schedule";

/** What the person filled in for a channel. */
export type Draft = {
  name: string;
  source: OwnSource;
  /** What it plays: the chosen titles, or what the list holds now. */
  titles: Title[];
  order: OwnOrder;
  count: boolean;
};

export const draftOf = (channel: OwnChannel | null, name: string): Draft => {
  const lineup = channel?.lineups.at(-1);
  return {
    name: channel?.name ?? name,
    source: channel?.source ?? { kind: "titles" },
    titles: (lineup?.items ?? []).map((item) => ({
      id: item.i,
      type: item.t,
      name: item.n,
      poster: item.p,
    })),
    order: lineup?.order ?? "mixed",
    count: channel?.count ?? false,
  };
};

/**
 * The channel of a draft, or null when none of its titles could be looked up. `left` names the
 * titles that had to stay out.
 */
export async function channelOf(
  draft: Draft,
  was: OwnChannel | null,
  fresh: { id: string; seed: number },
  look: LookUp,
  now: () => number,
  options: { signal?: AbortSignal; onDone?: (done: number) => void } = {},
): Promise<{ channel: OwnChannel | null; left: string[] }> {
  const known = new Map<string, OwnItem>(was?.lineups.at(-1)?.items.map((item) => [item.i, item]));
  const { items, left } = await lookUp(draft.titles, look, { known, ...options });
  if (!items.length) return { channel: null, left };
  const at = now();
  const rest = {
    name: draft.name.trim(),
    count: draft.count,
    source: draft.source,
    seen: draft.source.kind === "titles" ? undefined : titlesMark(draft.titles),
  };
  if (was) return { channel: { ...edited(was, { order: draft.order, items }, at), ...rest }, left };
  const lineups = [{ since: at, order: draft.order, items, made: at }];
  return { channel: { ...fresh, ...rest, lineups, at }, left };
}

/** Films and shows in turn, without those that are there already. */
export function withMore(titles: Title[], ...more: Title[][]): Title[] {
  const all = new Map(titles.map((title) => [title.id, title]));
  for (let at = 0; at < Math.max(0, ...more.map((one) => one.length)); at++)
    for (const list of more) if (list[at] && !all.has(list[at].id)) all.set(list[at].id, list[at]);
  return [...all.values()].slice(0, MAX_TITLES);
}
