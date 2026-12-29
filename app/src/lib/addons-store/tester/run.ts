import {
  TestFailure,
  type CatalogSize,
  type TestAnswer,
  type TestReason,
  type TestResult,
  type TitleResult,
} from "./model";
import type { TestTitle } from "./titles";
import { verdictOf } from "./verdict";

/** How one add-on is asked. Everything a test needs to know about it is in here. */
export type Probe = {
  titles: TestTitle[];
  /** Titles asked for at the same time. */
  lanes: number;
  /** Whether it is still installed and turned on. */
  here: () => boolean;
  ask: (title: TestTitle, signal: AbortSignal, limitMs: number) => Promise<TestAnswer>;
  /** Titles out of its own lists, for one that knows no others. */
  own?: (signal: AbortSignal) => Promise<TestTitle[]>;
  size?: (signal: AbortSignal) => Promise<CatalogSize | undefined>;
  /** It answers from this device or this network, so it needs no internet. */
  local?: boolean;
  /** Pier has nothing to try it on. */
  unsupported?: boolean;
};

export type RunEnd =
  { end: "done"; result: TestResult } | { end: "stopped" } | { end: "gone" } | { end: "offline" };

export type RunOptions = {
  signal: AbortSignal;
  /** Called after each title with those done so far and how many there are in all. */
  onTitle?: (done: TitleResult[], total: number) => void;
  limits?: { title: number; total: number };
  now?: () => number;
  offline?: () => boolean;
  /** Whether anything else answers. Only asked when nothing of the add-on did. */
  connected?: () => Promise<boolean>;
};

export const LIMITS = { title: 25_000, total: 120_000 };
const SIZE_MS = 25_000;
/** Kept of a whole test. An add-on that writes the file's name there has another for each title. */
const LANGUAGES = 100;
/** Failures in a row after which asking on would only be a bother to the site. */
const ENOUGH: Partial<Record<TestReason, number>> = {
  key: 1,
  busy: 1,
  offline: 1,
  unsupported: 1,
  blocked: 2,
};
const ENOUGH_OTHERS = 3;

/** Reasons that are no word about any single title. */
const saysNothing = (why: TestReason | undefined): boolean =>
  why === "key" || why === "offline" || why === "unsupported";

const reasonOf = (error: unknown): TestReason =>
  error instanceof TestFailure ? error.why : "failed";

/** Settles with the work, or with a "slow" once its time is over, whether or not the work heeds it. */
async function within<T>(
  ms: number,
  outer: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const inner = new AbortController();
  let end = () => {};
  const over = new Promise<never>((_, reject) => {
    const quit = () => {
      reject(outer.reason);
      inner.abort(outer.reason);
    };
    const timer = setTimeout(() => {
      reject(new TestFailure("slow"));
      inner.abort();
    }, ms);
    outer.addEventListener("abort", quit);
    end = () => {
      clearTimeout(timer);
      outer.removeEventListener("abort", quit);
    };
    if (outer.aborted) quit();
  });
  try {
    return await Promise.race([over, work(inner.signal)]);
  } finally {
    end();
  }
}

export async function runTest(probe: Probe, options: RunOptions): Promise<RunEnd> {
  const now = options.now ?? (() => performance.now());
  const limits = options.limits ?? LIMITS;
  const offline = () => !probe.local && !!options.offline?.();
  if (!probe.here()) return { end: "gone" };
  if (probe.unsupported)
    return {
      end: "done",
      result: { at: Date.now(), verdict: "unsupported", titles: [], left: 0 },
    };
  if (offline()) return { end: "offline" };

  const all = new AbortController();
  let timeUp = false;
  const quit = () => all.abort(options.signal.reason);
  options.signal.addEventListener("abort", quit);
  if (options.signal.aborted) quit();
  const clock = setTimeout(() => {
    timeUp = true;
    all.abort();
  }, limits.total);
  const started = now();
  const late = () => timeUp || now() - started >= limits.total;

  const done: (TitleResult | undefined)[] = [];
  const langs = new Set<string>();
  let titles = probe.titles;
  let refused: TestReason | undefined;
  let gone = false;
  let inARow = 0;
  const finished = () => done.filter((one): one is TitleResult => !!one);

  /** False once there is no point in asking on. */
  const failed = (why: TestReason): boolean => {
    inARow += 1;
    if (inARow >= (ENOUGH[why] ?? ENOUGH_OTHERS)) refused ??= why;
    return !refused;
  };

  const askOne = async (at: number): Promise<void> => {
    const title = titles[at]!;
    const from = now();
    const base = { title: title.title, kind: title.kind };
    try {
      const { langs: spoken, ...answer } = await within(limits.title, all.signal, (signal) =>
        probe.ask(title, signal, limits.title),
      );
      for (const one of spoken ?? []) if (langs.size < LANGUAGES) langs.add(one);
      const found = answer.count > 0;
      if (found || !answer.why) inARow = 0;
      else failed(answer.why);
      done[at] = {
        ...base,
        ...answer,
        found,
        why: found ? undefined : answer.why,
        ms: Math.round(now() - from),
      };
    } catch (error) {
      // Cut off by the end of the test, not by the add-on.
      if (all.signal.aborted) return;
      const why = reasonOf(error);
      failed(why);
      if (saysNothing(why)) return;
      done[at] = {
        ...base,
        found: false,
        count: 0,
        unit: "results",
        why,
        ms: Math.round(now() - from),
      };
    }
  };

  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < titles.length && !refused && !all.signal.aborted && !late()) {
      if (!probe.here()) {
        gone = true;
        all.abort();
        return;
      }
      if (offline()) {
        refused = "offline";
        return;
      }
      await askOne(next++);
      if (!all.signal.aborted) options.onTitle?.(finished(), titles.length);
    }
  };

  try {
    if (probe.own) {
      try {
        titles = [...titles, ...(await within(limits.title, all.signal, probe.own))];
      } catch (error) {
        if (!all.signal.aborted) refused = reasonOf(error);
      }
    }
    options.onTitle?.([], titles.length);
    await Promise.all(Array.from({ length: probe.lanes }, lane));

    let catalog: CatalogSize | undefined;
    if (probe.size && !refused && !all.signal.aborted && !late() && probe.here())
      catalog = await within(SIZE_MS, all.signal, probe.size).catch(() => undefined);

    if (options.signal.aborted) return { end: "stopped" };
    if (gone || !probe.here()) return { end: "gone" };
    if (refused === "offline" || offline()) return { end: "offline" };

    const tried = finished();
    const nothing = !tried.some((one) => one.found) && !catalog?.titles;
    const silent = nothing && (refused !== undefined || tried.some((one) => one.why));
    if (silent && !saysNothing(refused) && !probe.local && !(await (options.connected?.() ?? true)))
      return { end: "offline" };
    if (options.signal.aborted) return { end: "stopped" };

    const left = titles.length - tried.length;
    return {
      end: "done",
      result: {
        at: Date.now(),
        ...verdictOf(tried, refused, catalog),
        titles: saysNothing(refused) ? [] : tried,
        left: saysNothing(refused) ? 0 : left,
        ...(left > 0 && !saysNothing(refused)
          ? { stopped: refused ? ("refused" as const) : ("time" as const) }
          : {}),
        ...(catalog ? { catalog } : {}),
        ...(langs.size ? { langs: [...langs] } : {}),
      },
    };
  } finally {
    clearTimeout(clock);
    options.signal.removeEventListener("abort", quit);
    all.abort();
  }
}
