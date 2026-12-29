import type { Meta } from "@/lib/cinemeta";
import type { Settings } from "@/lib/settings";
import type { NavItemId } from "@/chrome/nav-items";
import { isFilmLanguage, type FilmLanguage } from "./films";
import { INTERESTS } from "./interests";
import { sourcesAsked, type sourceFields, type SourceAnswer } from "./sources";

/*
 * Where somebody is in setup, so that Pier closed halfway goes on there. The choices themselves are
 * in the settings already; this is the rest. It goes when setup is finished or skipped.
 */

export const LAST_STEP = 6;

/**
 * Where the steps of the first version are now. It had: opening, watching, signing in, Home (your
 * accounts), taste, extras, ready.
 */
const BEFORE = [0, 2, 6, 6, 4, 6, 6];
/** The order after that had every step but "Where should Pier play from?". */
const SIX = [0, 1, 2, 4, 5, 6];

/** What was added on the last step. Live TV and the child's profile are looked up by id. */
export type SetupExtras = {
  live?: string;
  /** The playlist is one of the free channel lists. */
  free?: boolean;
  kid?: string;
  list?: boolean;
  manga?: boolean;
};

export type SetupProgress = {
  /** Which order of steps `at` and `seen` count in. */
  flow: 3;
  /** 0 is the language, then the six other steps. */
  at: number;
  seen: number;
  film: FilmLanguage;
  picked: boolean;
  learning: boolean;
  /** "How do you watch?" was answered. */
  answered: boolean;
  /** What they are into, once that question was reached. */
  into?: NavItemId[];
  /** Where Pier plays from, once something was chosen there. */
  from?: SourceAnswer;
  /** The settings that question changes, as they were before setup. */
  fromBefore?: ReturnType<typeof sourceFields>;
  /** What was changed on the first questions and is not saved yet. */
  tried?: { into: boolean; watch: boolean; from?: boolean };
  /** What was learned before setup asked. */
  before: Settings["sublingTv"];
  /** Pier started without Subling, so "Just watch" leaves it off. */
  without: boolean;
  picks: Meta[];
  /** Those that count as loved already. */
  voted: Meta[];
  extras: SetupExtras;
  /** Whose setup it is. */
  profile?: string;
};

const slim = (m: Meta) => {
  const { id, imdb_id, type, name, poster } = m;
  const kind = (m as { kind?: string }).kind;
  return { id, imdb_id, type, name, poster, kind } as Meta;
};
const metas = (raw: unknown): Meta[] =>
  Array.isArray(raw) ? raw.filter((m) => m && typeof m.id === "string" && m.name) : [];
const step = (raw: unknown, last = LAST_STEP) =>
  Number.isInteger(raw) ? Math.max(0, Math.min(last, raw as number)) : 0;

export const keepProgress = (now: SetupProgress): SetupProgress => ({
  ...now,
  picks: now.picks.map(slim),
  voted: now.voted.map(slim),
});

/** What is stored, or null for a setup that starts at the beginning. */
export function readProgress(raw: unknown): SetupProgress | null {
  const was = raw as Partial<SetupProgress> | null | undefined;
  if (!was || typeof was !== "object") return null;
  const flow = was.flow as number | undefined;
  const old = flow === 3 ? null : flow === 2 ? SIX : BEFORE;
  const now = (raw: unknown) => (old ? old[step(raw, old.length - 1)] : step(raw));
  // Everything seen in the old order can be reached in the new one.
  const at = now(was.at);
  const seen = Math.max(
    old ? at : 0,
    ...(old ? old.slice(0, step(was.seen, old.length - 1) + 1) : [now(was.seen)]),
  );
  if (!seen) return null;
  if (!was.before || typeof was.before !== "object") return null;
  if (typeof was.film !== "string" || !isFilmLanguage(was.film)) return null;
  const x = was.extras ?? {};
  return {
    flow: 3,
    at: Math.min(at, seen),
    seen,
    film: was.film,
    picked: !!was.picked,
    learning: !!was.learning,
    answered: !!was.answered,
    into: Array.isArray(was.into) ? INTERESTS.filter((id) => was.into!.includes(id)) : undefined,
    from: Array.isArray(was.from?.kinds)
      ? {
          kinds: sourcesAsked().filter((id) => was.from!.kinds.includes(id)),
          how: was.from.how === "debrid" || was.from.how === "direct" ? was.from.how : undefined,
        }
      : undefined,
    fromBefore: was.fromBefore && typeof was.fromBefore === "object" ? was.fromBefore : undefined,
    tried: was.tried && {
      into: !!was.tried.into,
      watch: !!was.tried.watch,
      from: !!was.tried.from,
    },
    before: was.before,
    without: !!was.without,
    picks: metas(was.picks),
    voted: metas(was.voted),
    profile: typeof was.profile === "string" ? was.profile : undefined,
    extras: {
      live: typeof x.live === "string" ? x.live : undefined,
      free: !!x.free,
      kid: typeof x.kid === "string" ? x.kid : undefined,
      list: !!x.list,
      manga: !!x.manga,
    },
  };
}
