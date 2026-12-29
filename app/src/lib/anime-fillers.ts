import { animeCatalogRequest } from "./providers/anime-catalog-client";
import { fetch as tauriHttpFetch } from "@tauri-apps/plugin-http";

const CACHE_KEY = "harbor.animefillercache.v2";
const TTL_MS = 14 * 24 * 60 * 60 * 1000;
const NEG_TTL_MS = 24 * 60 * 60 * 1000;
const AFL = "https://www.animefillerlist.com/shows";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Harbor";
const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type FillerEntry = {
  fillers: number[];
  t: number;
  ok?: boolean;
  /** Part of the original story and part not. */
  mixed?: number[];
  /** The last number of the list: tells whether it counts this season or the whole show. */
  last?: number;
};
type FillerCache = Record<string, FillerEntry>;

function readCache(): FillerCache {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as FillerCache) : {};
  } catch {
    return {};
  }
}

function writeCache(cache: FillerCache): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {}
}

function expandRanges(tokens: string[]): number[] {
  const out = new Set<number>();
  for (const tk of tokens) {
    const range = tk.split("-");
    if (range.length === 2) {
      const a = Number(range[0]);
      const b = Number(range[1]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        for (let n = a; n <= b; n++) if (n > 0) out.add(n);
      }
    } else {
      const v = Number(tk);
      if (Number.isFinite(v) && v > 0) out.add(v);
    }
  }
  return [...out];
}

function extractList(html: string, label: string): number[] {
  const m = html.match(
    new RegExp(`<span class="Label">${label}:<\\/span><span class="Episodes">([\\s\\S]*?)<\\/span>`),
  );
  if (!m) return [];
  const text = m[1].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ");
  const tokens = text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return expandRanges(tokens);
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’.:,!?]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function malInfo(malId: number): Promise<{ titles: string[]; year?: number }> {
  try {
    const j = await animeCatalogRequest<{
      title?: string;
      title_english?: string;
      titles?: Array<{ title?: string }>;
      year?: number;
      aired?: { from?: string };
    }>(`/anime/${malId}`);
    const d = j?.data ?? {};
    const titles: string[] = [];
    if (d.title_english) titles.push(d.title_english);
    if (d.title) titles.push(d.title);
    for (const x of d.titles ?? []) if (x?.title) titles.push(x.title);
    const year = d.year ?? (d.aired?.from ? Number(d.aired.from.slice(0, 4)) : undefined);
    return { titles, year: year && Number.isFinite(year) ? year : undefined };
  } catch {
    return { titles: [] };
  }
}

function slugCandidates(titles: string[], year?: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (s: string) => {
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  };
  for (const title of titles) {
    const base = slugify(title);
    if (!base) continue;
    if (year) push(`${base}-${year}`);
    push(`${base}-tv`);
    push(base);
  }
  return out.slice(0, 12);
}

function lastNumber(html: string): number {
  let last = 0;
  for (const m of html.matchAll(/id="eps-(\d+)"/g)) last = Math.max(last, Number(m[1]));
  return last;
}

/** The site asks for ten seconds between two pages. */
const AFL_GAP_MS = 10_000;
let line: Promise<unknown> = Promise.resolve();
let nextAt = 0;

function fetchShow(slug: string): Promise<string | null> {
  const turn = line.then(async () => {
    const wait = nextAt - Date.now();
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    try {
      return await loadShow(slug);
    } finally {
      nextAt = Date.now() + AFL_GAP_MS;
    }
  });
  line = turn;
  return turn;
}

async function loadShow(slug: string): Promise<string | null> {
  try {
    const url = `${AFL}/${slug}`;
    const r = isTauri
      ? await tauriHttpFetch(url, { method: "GET", headers: { "User-Agent": UA } })
      : await fetch(url);
    if (!r.ok) return null;
    return await r.text();
  } catch {
    return null;
  }
}

const inflight = new Map<number, Promise<FillerEntry>>();
const NOTHING: FillerEntry = { fillers: [], t: 0 };

/** What animefillerlist.com says about this show; `ok` is missing when it has no page for it. */
export async function fillerList(malId: number | null): Promise<FillerEntry> {
  if (!malId || !Number.isFinite(malId)) return NOTHING;
  const hit = readCache()[malId];
  if (hit && Date.now() - hit.t < (hit.ok ? TTL_MS : NEG_TTL_MS)) return hit;
  const existing = inflight.get(malId);
  if (existing) return existing;
  const p = (async (): Promise<FillerEntry> => {
    let entry: FillerEntry = { fillers: [], t: Date.now(), ok: false };
    try {
      const { titles, year } = await malInfo(malId);
      for (const slug of slugCandidates(titles, year)) {
        const html = await fetchShow(slug);
        if (html) {
          entry = {
            fillers: extractList(html, "Filler Episodes"),
            mixed: extractList(html, "Mixed Canon/Filler Episodes"),
            last: lastNumber(html),
            t: Date.now(),
            ok: true,
          };
          break;
        }
      }
    } catch {}
    const next = readCache();
    const before = next[malId];
    // Without internet the list from before still holds; it is asked for again tomorrow.
    if (!entry.ok && before?.fillers.length)
      entry = { ...before, ok: false, t: Date.now() };
    next[malId] = entry;
    writeCache(next);
    return entry;
  })().finally(() => inflight.delete(malId));
  inflight.set(malId, p);
  return p;
}

export async function fillerEpisodes(malId: number | null): Promise<Set<number>> {
  return new Set((await fillerList(malId)).fillers);
}
