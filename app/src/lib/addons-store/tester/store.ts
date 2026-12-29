import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { useSyncExternalStore } from "react";
import { subscribeWhoIsHere, whoIsHere } from "@/lib/child-open";
import { isOffline } from "@/lib/offline-mode";
import { safeFetch } from "@/lib/safe-fetch";
import type {
  CatalogSize,
  TestKind,
  TestReason,
  TestResult,
  TestTarget,
  TestUnit,
  TitleResult,
  Verdict,
} from "./model";
import { tidyNames } from "./names";
import { makeProbe, sitesOf } from "./probes";
import { runTest, type Probe, type RunEnd, type RunOptions } from "./run";

/** On this device only: what an add-on finds depends on the line and the country it is asked from. */
export const TESTS_KEY = "harbor.addon-tests.v1";
const KEEP = 200;
/** Add-ons tested at the same time, each of another site. */
const AT_ONCE = 3;

export type RunningTest = { done: TitleResult[]; total: number };
export type TestBatch = {
  /** Finished ones out of all that were on when it started. */
  done: number;
  total: number;
  running: boolean;
  /** Set when it ended early or some gave no verdict. */
  end?: "stopped" | "offline";
};
/** How the last test of an add-on ended, when it left no result. */
export type TestEnd = "offline" | "gone";

/** The key of a row can hold an address with a password in it, so only this is written down. */
const nameFor = (key: string): string => bytesToHex(sha256(utf8ToBytes(key))).slice(0, 32);

type Saved = Record<string, TestResult>;
let saved: Saved | null = null;
const running = new Map<string, RunningTest & { stop: AbortController }>();
const ended = new Map<string, TestEnd>();
let batch: (TestBatch & { stop: AbortController }) | null = null;
const listeners = new Set<() => void>();
let version = 0;

function tell(): void {
  version += 1;
  for (const one of listeners) one();
}

const all = <T extends string>(words: Record<T, true>) => words;
const VERDICTS = all<Verdict>({
  good: true,
  okay: true,
  weak: true,
  none: true,
  key: true,
  unsupported: true,
});
const REASONS = all<TestReason>({
  offline: true,
  key: true,
  blocked: true,
  busy: true,
  slow: true,
  down: true,
  changed: true,
  failed: true,
  empty: true,
  unsupported: true,
});
const KINDS = all<TestKind>({
  anime: true,
  films: true,
  series: true,
  manga: true,
  comics: true,
  books: true,
  live: true,
  sites: true,
  lists: true,
});
const UNITS = all<TestUnit>({
  streams: true,
  chapters: true,
  subtitles: true,
  titles: true,
  results: true,
  details: true,
});
const isOne = <T extends string>(words: Record<T, true>, one: unknown): one is T =>
  typeof one === "string" && Object.hasOwn(words, one);
const isCount = (one: unknown): one is number =>
  typeof one === "number" && Number.isFinite(one) && one >= 0;
const tidy = tidyNames();

function readTitle(one: Partial<Record<keyof TitleResult, unknown>> | null): TitleResult | null {
  if (!one || !isOne(KINDS, one.kind) || !isOne(UNITS, one.unit)) return null;
  const { kind, unit, count, ms, found, best, dub, sub, why } = one;
  const title = tidy(one.title);
  if (!title || !isCount(count) || !isCount(ms) || typeof found !== "boolean") return null;
  return {
    title,
    kind,
    found,
    count,
    unit,
    ms,
    ...(typeof best === "string" ? { best } : {}),
    ...(typeof dub === "boolean" ? { dub } : {}),
    ...(typeof sub === "boolean" ? { sub } : {}),
    ...(isOne(REASONS, why) ? { why } : {}),
  };
}

/** A saved result as far as it can be shown, or null when what matters of it is damaged. */
function readResult(value: unknown): TestResult | null {
  const one = value as Partial<Record<keyof TestResult, unknown>> | null;
  if (!one || !isCount(one.at) || !isOne(VERDICTS, one.verdict) || !isCount(one.left)) return null;
  if (!Array.isArray(one.titles)) return null;
  const titles = one.titles.map(readTitle);
  if (!titles.every((title) => title !== null)) return null;
  const { at, verdict, left, why, stopped, langs } = one;
  const size = one.catalog as Partial<CatalogSize> | null | undefined;
  return {
    at,
    verdict,
    titles,
    left,
    ...(isOne(REASONS, why) ? { why } : {}),
    ...(stopped === "time" || stopped === "refused" ? { stopped } : {}),
    ...(size && isCount(size.lists) && isCount(size.counted) && isCount(size.titles)
      ? { catalog: { lists: size.lists, counted: size.counted, titles: size.titles } }
      : {}),
    ...(Array.isArray(langs)
      ? { langs: langs.flatMap((lang) => (typeof lang === "string" && tidy(lang)) || []) }
      : {}),
  };
}

function results(): Saved {
  if (saved) return saved;
  try {
    const read = JSON.parse(localStorage.getItem(TESTS_KEY) ?? "{}") as Record<string, unknown>;
    saved = Object.fromEntries(
      Object.entries(read ?? {}).flatMap(([name, one]) => {
        const result = readResult(one);
        return result ? [[name, result]] : [];
      }),
    );
  } catch {
    saved = {};
  }
  return saved;
}

function save(key: string, result: TestResult): void {
  saved = Object.fromEntries(
    Object.entries({ ...results(), [nameFor(key)]: result })
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, KEEP),
  );
  try {
    localStorage.setItem(TESTS_KEY, JSON.stringify(saved));
  } catch {
    // No room: it stays until the app closes.
  }
}

export const testResult = (key: string): TestResult | undefined => results()[nameFor(key)];

/** Something that always answers, to tell a dead add-on from a dead line. */
async function connected(): Promise<boolean> {
  if (isOffline()) return false;
  try {
    const answer = await safeFetch("https://v3-cinemeta.strem.io/manifest.json", {
      signal: AbortSignal.timeout(6_000),
    });
    return answer.status > 0;
  } catch {
    return false;
  }
}

// The app gives a dropped line two seconds before it calls itself offline. A test
// that goes wrong in those is no word about the add-on.
const noConnection = () => isOffline() || navigator.onLine === false;

type Tools = Pick<RunOptions, "connected" | "offline" | "limits"> & {
  probe?: (target: TestTarget) => Probe;
  sites?: (target: TestTarget) => string[];
};

export async function startTest(target: TestTarget, tools: Tools = {}): Promise<RunEnd["end"]> {
  const { key } = target;
  if (running.has(key)) return "stopped";
  const stop = new AbortController();
  const mine = { done: [] as TitleResult[], total: 0, stop };
  running.set(key, mine);
  ended.delete(key);
  tell();
  let end: RunEnd;
  try {
    end = await runTest((tools.probe ?? makeProbe)(target), {
      signal: stop.signal,
      offline: tools.offline ?? noConnection,
      connected: tools.connected ?? connected,
      limits: tools.limits,
      onTitle: (done, total) => {
        mine.done = done;
        mine.total = total;
        tell();
      },
    });
  } catch {
    end = stop.signal.aborted
      ? { end: "stopped" }
      : {
          end: "done",
          result: { at: Date.now(), verdict: "none", why: "failed", titles: [], left: 0 },
        };
  }
  running.delete(key);
  if (end.end === "done") save(key, end.result);
  else if (end.end !== "stopped") ended.set(key, end.end);
  tell();
  return end.end;
}

export function stopTest(key: string): void {
  running.get(key)?.stop.abort();
}

/** A few at a time and never two of one site. Whatever is off is left alone. */
export async function testAll(targets: TestTarget[], tools: Tools = {}): Promise<void> {
  if (batch?.running) return;
  const stop = new AbortController();
  const mine = { done: 0, total: targets.length, running: true, stop } as NonNullable<typeof batch>;
  batch = mine;
  tell();
  const waiting = [...targets];
  const busy = new Set<string>();
  const sites = tools.sites ?? sitesOf;
  let noLine = false;

  await new Promise<void>((finished) => {
    let working = 0;
    const next = (): void => {
      while (working < AT_ONCE && waiting.length && !stop.signal.aborted) {
        const at = waiting.findIndex((one) => !sites(one).some((site) => busy.has(site)));
        if (at < 0) break;
        const [target] = waiting.splice(at, 1);
        const own = sites(target!);
        for (const site of own) busy.add(site);
        working += 1;
        void startTest(target!, {
          ...tools,
          ...(noLine ? { offline: () => true } : {}),
        }).then((end) => {
          // The rest would only wait to find out the same.
          if (end === "offline") noLine = true;
          for (const site of own) busy.delete(site);
          working -= 1;
          mine.done += 1;
          tell();
          next();
        });
      }
      if (!working && (stop.signal.aborted || !waiting.length)) finished();
    };
    stop.signal.addEventListener("abort", () => {
      for (const target of targets) stopTest(target.key);
      next();
    });
    next();
  });
  mine.running = false;
  if (stop.signal.aborted) mine.end = "stopped";
  else if (noLine) mine.end = "offline";
  tell();
}

export function stopAll(): void {
  batch?.stop.abort();
}

// What somebody started doesn't go on for whoever comes after.
let who = whoIsHere();
subscribeWhoIsHere(() => {
  const now = whoIsHere();
  if (now === who) return;
  who = now;
  stopAll();
  for (const one of running.values()) one.stop.abort();
  batch = null;
  ended.clear();
  tell();
});

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
const read = () => version;

export function useAddonTests(): {
  resultOf: (key: string) => TestResult | undefined;
  runningOf: (key: string) => RunningTest | undefined;
  endOf: (key: string) => TestEnd | undefined;
  batch: TestBatch | null;
} {
  useSyncExternalStore(subscribe, read, read);
  return {
    resultOf: testResult,
    runningOf: (key) => running.get(key),
    endOf: (key) => ended.get(key),
    batch,
  };
}
