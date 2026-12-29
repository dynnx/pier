import { safeFetch } from "@/lib/safe-fetch";
import { rateLimitDelaySeconds } from "./autosync/sub-source-contract";

/**
 * The lists of subtitles that sources answer with. The search that runs by itself with every video
 * asks each address once in ten minutes, and a source that said "too many requests" is left alone
 * until its own time is over, by searches pressed by hand too.
 */
const KEEP_MS = 10 * 60_000;
const KEEP_AT_MOST = 60;
const REST_SEC = 60;

type Listed = { at: number; list: Promise<unknown> };
const answers = new Map<string, Listed>();
const restingUntil = new Map<string, number>();

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** The answer as read from JSON, or null when the source gave none. */
export async function requestSubtitleList(
  url: string,
  { reuse = false, doFetch = safeFetch }: { reuse?: boolean; doFetch?: typeof safeFetch } = {},
): Promise<unknown> {
  const host = hostOf(url);
  const known = answers.get(url);
  if (reuse && known && Date.now() - known.at < KEEP_MS) return await known.list;
  if (Date.now() < (restingUntil.get(host) ?? 0)) return null;

  const list = (async () => {
    const response = await doFetch(url, { headers: { Accept: "application/json" } });
    if (response.status === 429)
      restingUntil.set(host, Date.now() + rateLimitDelaySeconds(response, REST_SEC) * 1000);
    return response.ok ? ((await response.json()) as unknown) : null;
  })().catch(() => null);

  if (reuse) {
    const entry = { at: Date.now(), list };
    answers.delete(url);
    answers.set(url, entry);
    for (const oldest of answers.keys()) {
      if (answers.size <= KEEP_AT_MOST) break;
      answers.delete(oldest);
    }
    // No answer is not the same as no subtitles.
    void list.then((data) => {
      if (data == null && answers.get(url) === entry) answers.delete(url);
    });
  }
  return await list;
}

export function forgetSubtitleLists(): void {
  answers.clear();
  restingUntil.clear();
}
