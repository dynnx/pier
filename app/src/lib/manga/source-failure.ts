/**
 * Why a source gave nothing.
 * changed: the site answers, but not the way its extension expects.
 * failed: no reason is known.
 */
export type SourceFailure =
  "failed" | "offline" | "down" | "slow" | "blocked" | "busy" | "changed" | "empty";

export class MangaSourceError extends Error {
  readonly why: SourceFailure;
  /** The site said that this page isn't there. */
  readonly gone: boolean;
  constructor(why: SourceFailure, cause?: unknown, gone = false) {
    super(cause instanceof Error ? cause.message : `Manga source: ${why}`, { cause });
    this.name = "MangaSourceError";
    this.why = why;
    this.gone = gone;
  }
}

/** What a site's status says about it, or null for an ordinary answer. */
export function failureOfStatus(status: number, challenged = false): SourceFailure | null {
  if (challenged || status === 401 || status === 403 || status === 451) return "blocked";
  if (status === 429) return "busy";
  if (status >= 500) return "down";
  return status >= 400 ? "changed" : null;
}

const STATUS = /\((\d{3})\)|\bstatus:? (\d{3})\b|\bHTTP (\d{3})\b/i;

function statusIn(text: string): number | null {
  const found = STATUS.exec(text);
  return found ? Number(found[1] ?? found[2] ?? found[3]) : null;
}

const isGone = (status: number | null) => status === 404 || status === 410;

/** Only the site can say so. A page its extension can't read is no such word. */
export function pageGone(error: unknown): boolean {
  if (error instanceof MangaSourceError && error.gone) return true;
  return isGone(statusIn(error instanceof Error ? error.message : String(error ?? "")));
}

export function failureOf(error: unknown, otherwise: SourceFailure = "failed"): SourceFailure {
  if (error instanceof MangaSourceError) return error.why;
  if (globalThis.navigator?.onLine === false) return "offline";
  const name = error instanceof Error ? error.name : "";
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (name === "TimeoutError" || /timed? ?out|deadline|attempt budget/i.test(text)) return "slow";
  if (/short break|too many requests/i.test(text)) return "busy";
  const status = statusIn(text);
  if (status !== null) return failureOfStatus(status) ?? otherwise;
  if (
    /couldn't reach|unreachable|did not respond|failed to fetch|load failed|error sending request|connection|\bdns\b|network error/i.test(
      text,
    )
  )
    return "down";
  return otherwise;
}

/**
 * Listens to one extension's requests. An extension hands back an empty list, or trips
 * over an error page, where the site refused it; this tells that from "nothing found".
 */
export class RequestWatch {
  private count = 0;
  private lastGood = 0;
  private lastBad: { at: number; why: SourceFailure; gone?: boolean } | null = null;

  answered(status: number, challenged = false): void {
    this.count += 1;
    const why = failureOfStatus(status, challenged);
    if (why) this.lastBad = { at: this.count, why, gone: isGone(status) };
    else this.lastGood = this.count;
  }

  unanswered(error: unknown): void {
    this.count += 1;
    this.lastBad = { at: this.count, why: failureOf(error, "down") };
  }

  /** `nothing` "refused": no answer at all is a failure too, unless the page just isn't there. */
  async run<T>(ask: () => Promise<T>, nothing?: "refused"): Promise<T> {
    const from = this.count;
    const bad = () => (this.lastBad && this.lastBad.at > from ? this.lastBad : null);
    let value: T;
    try {
      value = await ask();
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      const last = bad();
      if (last && last.at > this.lastGood) throw new MangaSourceError(last.why, error, last.gone);
      throw new MangaSourceError(failureOf(error, "changed"), error);
    }
    // Nothing found is only true where the site gave at least one real answer.
    const last = bad();
    if (Array.isArray(value) && value.length === 0 && last && this.lastGood <= from)
      throw new MangaSourceError(last.why);
    if (nothing && value == null && last && last.why !== "changed" && this.lastGood <= from)
      throw new MangaSourceError(last.why);
    return value;
  }
}

/** How long a source is waited for before the page goes on without it. */
export const SLOW_SOURCE_MS = 20_000;

/**
 * Settles with the task, or after a while with `onSlow`. The task is not stopped: what it
 * still brings is welcome, and a person may be answering a site's check.
 */
export function untilSlow(
  task: Promise<unknown>,
  onSlow: () => void,
  ms = SLOW_SOURCE_MS,
): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      onSlow();
      resolve();
    }, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    task.then(done, done);
  });
}
