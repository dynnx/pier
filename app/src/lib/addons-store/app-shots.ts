import { safeFetch } from "@/lib/safe-fetch";
import { idbCacheGet, idbCacheSet } from "@/lib/idb-cache";

/** A picture a service shows of its own app, and how wide it is for its height. */
export type AppShot = { src: string; ratio: number };
export type AppPictures = { shots: AppShot[]; logo?: string };

const KEEP_MS = 14 * 24 * 60 * 60_000;
const MOST = 5;
const asked = new Map<number, Promise<AppPictures>>();

/** "…/392x696bb.jpg" says its own size, so the room for it is there before it is. */
function shotOf(value: unknown): AppShot | null {
  if (typeof value !== "string" || !value.startsWith("https://")) return null;
  const size = /\/(\d+)x(\d+)[a-z]*\.\w+$/i.exec(value);
  const ratio = size ? Number(size[1]) / Number(size[2]) : 0;
  if (!(ratio > 0.3 && ratio < 3)) return null;
  // Twice the 300 it is shown at.
  const height = 600;
  return {
    src: value.replace(/\/\d+x\d+[a-z]*(\.\w+)$/i, `/${Math.round(ratio * height)}x${height}bb$1`),
    ratio,
  };
}

export function readAppPictures(answer: unknown): AppPictures {
  const one = (answer as { results?: unknown[] } | null)?.results?.[0] as
    { screenshotUrls?: unknown; artworkUrl512?: unknown } | undefined;
  const shots = Array.isArray(one?.screenshotUrls) ? one.screenshotUrls : [];
  const logo = one?.artworkUrl512;
  return {
    shots: shots
      .map(shotOf)
      .filter((shot) => shot !== null)
      .slice(0, MOST),
    logo: typeof logo === "string" && logo.startsWith("https://") ? logo : undefined,
  };
}

async function ask(app: number): Promise<AppPictures> {
  const key = `addon-app:v1:${app}`;
  const kept = await idbCacheGet(key).catch(() => null);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.data as AppPictures;
  try {
    const answer = await safeFetch(`https://itunes.apple.com/lookup?id=${app}`, {
      signal: AbortSignal.timeout(12_000),
    });
    if (!answer.ok) throw new Error(`status ${answer.status}`);
    const got = readAppPictures(await answer.json());
    await idbCacheSet(key, { at: Date.now(), data: got }).catch(() => {});
    return got;
  } catch (problem) {
    // Old ones are better than none, and offline there is nothing newer to have.
    if (kept) return kept.data as AppPictures;
    throw problem;
  }
}

/** What Apple's store shows of a service's app. Asked for once, and only when its page is open. */
export function appPictures(app: number): Promise<AppPictures> {
  const known = asked.get(app);
  if (known) return known;
  const job = ask(app);
  asked.set(app, job);
  job.catch(() => asked.delete(app));
  return job;
}
