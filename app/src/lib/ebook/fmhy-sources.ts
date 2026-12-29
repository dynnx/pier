import { safeFetchBytes } from "@/lib/safe-fetch";
import { bookFetch } from "./book-fetch";
import type { OpenBook } from "./open-catalogs";

/**
 * Free book sites from the FMHY reading list that are not open catalogues:
 *  - BDeBooks, ManyBooks — best-effort scrapers behind Cloudflare; they fail with a clear message when blocked.
 *  - eBookoz — browse only: its forum's guest search is disabled and attachments need an account.
 * Every EPUB is fetched from the site's own download link and checked for the ZIP/EPUB magic bytes.
 */

export type FmhyKind = "bdebooks" | "ebookoz" | "manybooks";

export const FMHYS: Record<FmhyKind, { name: string; base: string }> = {
  bdebooks: { name: "BDeBooks", base: "https://bdebooks.com" },
  ebookoz: { name: "eBookoz", base: "https://ebookoz.net" },
  manybooks: { name: "ManyBooks", base: "https://manybooks.net" },
};

export const isFmhyKind = (kind: unknown): kind is FmhyKind =>
  typeof kind === "string" && Object.hasOwn(FMHYS, kind);

/* ------------------------------ shared helpers ------------------------------ */

const HTML_HEADERS: Record<string, string> = {
  Accept: "text/html,application/xhtml+xml",
  "Accept-Language": "en-US,en;q=0.9",
};

function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&rsquo;/g, "'")
    .trim();
}

function isEpubBytes(buffer: ArrayBuffer): boolean {
  const head = new Uint8Array(buffer.slice(0, 4));
  return head[0] === 0x50 && head[1] === 0x4b; // PK zip magic — an EPUB is a ZIP.
}

function epubBuffer(response: Response): Promise<ArrayBuffer> {
  return response.arrayBuffer();
}

async function checkedEpub(
  download: Promise<Response>,
  notEpubMessage: string,
): Promise<ArrayBuffer> {
  const response = await download;
  if (!response.ok) throw new Error(`Download failed with HTTP ${response.status}.`);
  const buffer = await epubBuffer(response);
  if (!isEpubBytes(buffer)) throw new Error(notEpubMessage);
  return buffer;
}

function cloudflareBlocked(html: string): boolean {
  return /<title>\s*(Just a moment|Attention Required|Checking your browser)/i.test(html);
}

/* --------------------------------- BDeBooks --------------------------------- */

/** WordPress-style scrapers: search page → linked entries; the article body holds file links. */
async function wordpressSearch(
  siteName: string,
  base: string,
  term: string,
  signal?: AbortSignal,
): Promise<OpenBook[]> {
  const response = await bookFetch(
    `${base}/?s=${encodeURIComponent(term)}`,
    { signal, headers: HTML_HEADERS },
    30_000,
  );
  if (!response.ok) throw new Error(`${siteName} responded with HTTP ${response.status}.`);
  const html = await response.text();
  if (cloudflareBlocked(html)) throw new Error(`${siteName} is behind a Cloudflare challenge.`);
  const books: OpenBook[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(
    /<h\d class="[^"]*entry-title[^"]*"[^>]*>\s*<a href="([^"]+)"[^>]*>([\s\S]{0,300}?)<\/a>/g,
  )) {
    const link = match[1];
    const title = decodeEntities(match[2].replace(/<[^>]+>/g, ""));
    if (!title || seen.has(link)) continue;
    seen.add(link);
    books.push({
      id: link,
      title: title.trim(),
      authors: [],
      subjects: [],
      description: "",
      cover: undefined,
    });
  }
  return books;
}

async function wordpressEpub(
  siteName: string,
  base: string,
  pageUrl: string,
): Promise<ArrayBuffer> {
  const response = await bookFetch(
    pageUrl.startsWith("http") ? pageUrl : `${base}${pageUrl}`,
    { headers: HTML_HEADERS },
    30_000,
  );
  if (!response.ok) throw new Error(`${siteName} responded with HTTP ${response.status}.`);
  const html = await response.text();
  if (cloudflareBlocked(html)) throw new Error(`${siteName} is behind a Cloudflare challenge.`);
  const title = decodeEntities(
    html.match(/<meta property="og:title" content="([^"]+)"/)?.[1] ?? "",
  );
  const cover = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  void title;
  void cover;
  // File links in the article body, EPUB first.
  const files = [
    ...new Set(
      [...html.matchAll(/href="(https?:\/\/[^"]+?\.(?:epub|zip))"/gi)]
        .map((match) => match[1])
        .filter((url) => !/\.zip\/|wp-content\/uploads\/.*layout/i.test(url)),
    ),
  ].sort((a, b) => Number(b.endsWith(".epub")) - Number(a.endsWith(".epub")));
  if (!files.length) throw new Error(`${siteName} shows no download link for this book.`);
  let lastError = `${siteName} did not return an EPUB file for this book.`;
  for (const url of files.slice(0, 3)) {
    try {
      const download = await safeFetchBytes(url, undefined, 180_000);
      if (!download.ok) {
        lastError = `${siteName} download responded with HTTP ${download.status}.`;
        continue;
      }
      const buffer = await download.arrayBuffer();
      if (isEpubBytes(buffer)) return buffer;
      lastError = `${siteName}'s file for this book is not an EPUB.`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    }
  }
  throw new Error(lastError);
}

export async function bdebooksSearch(
  term: string,
  offset: number,
  signal?: AbortSignal,
): Promise<OpenBook[]> {
  return wordpressSearch("BDeBooks", `${FMHYS.bdebooks.base}/en/ebooks`, term, signal).then(
    (books) => books.slice(offset),
  );
}
export const bdebooksEpub = (id: string) => wordpressEpub("BDeBooks", FMHYS.bdebooks.base, id);

/* --------------------------------- ManyBooks -------------------------------- */

const MANYBOOKS_OPDS = `${FMHYS.manybooks.base}/opds/index.php`;

function opdsEntries(xml: string): OpenBook[] {
  const books: OpenBook[] = [];
  for (const match of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const body = match[1];
    const id = decodeEntities(body.match(/<id[^>]*>([\s\S]*?)<\/id>/)?.[1] ?? "");
    const title = decodeEntities(body.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? "");
    if (!id || !title) continue;
    const authors = [
      ...body.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g),
    ].map((found) => decodeEntities(found[1]));
    const summary = decodeEntities(body.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? "");
    const cover = body.match(
      /<link[^>]*rel="http:\/\/opds-catalogs\/thumbnail"[^>]*href="([^"]+)"/,
    )?.[1];
    books.push({
      id,
      title: title.trim(),
      authors,
      subjects: [],
      description: summary.slice(0, 500),
      cover,
    });
  }
  return books;
}

async function manybooksFetch(path: string, signal?: AbortSignal): Promise<string> {
  const response = await bookFetch(
    `${MANYBOOKS_OPDS}${path}`,
    { signal, headers: HTML_HEADERS },
    30_000,
  );
  if (!response.ok) throw new Error(`ManyBooks responded with HTTP ${response.status}.`);
  const xml = await response.text();
  if (cloudflareBlocked(xml)) throw new Error("ManyBooks is behind a Cloudflare challenge.");
  return xml;
}

export async function manybooksSearch(
  term: string,
  _offset: number,
  signal?: AbortSignal,
): Promise<OpenBook[]> {
  const path = term.trim() ? `/search.php?q=${encodeURIComponent(term)}` : "/index.php";
  return opdsEntries(await manybooksFetch(path, signal));
}

export async function manybooksEpub(id: string): Promise<ArrayBuffer> {
  // OPDS ids look like "https://manybooks.net/work/<slug>"; the acquisition link is on the entry.
  const xml = await manybooksFetch(`/detail.php?id=${encodeURIComponent(id)}`);
  const href =
    xml.match(/<link[^>]*type="application\/epub\+zip"[^>]*href="([^"]+)"/)?.[1] ??
    xml.match(/<link[^>]*href="([^"]+\.epub)[^"]*"/)?.[1];
  if (!href) throw new Error("ManyBooks shows no EPUB link for this book.");
  return checkedEpub(
    safeFetchBytes(decodeEntities(href), undefined, 180_000),
    "ManyBooks did not return an EPUB file.",
  );
}

/* ---------------------------------- eBookoz --------------------------------- */

/** Browse only: guest search is disabled in its phpBB config and attachments need an account. */
const EBOOKOZ_FORUM = `${FMHYS.ebookoz.base}/viewforum.php?f=34`; // "Latest eBooks"

export async function ebookozPopular(offset: number, signal?: AbortSignal): Promise<OpenBook[]> {
  const response = await bookFetch(
    EBOOKOZ_FORUM,
    { signal, headers: HTML_HEADERS },
    30_000,
  );
  if (!response.ok) throw new Error(`eBookoz responded with HTTP ${response.status}.`);
  const html = await response.text();
  if (cloudflareBlocked(html)) throw new Error("eBookoz is behind a Cloudflare challenge.");
  const books: OpenBook[] = [];
  for (const match of html.matchAll(
    /<a[^>]*class="topictitle"[^>]*href="([^"]+)"[^>]*>([\s\S]{0,300}?)<\/a>/g,
  )) {
    const topicId = match[1].match(/[&?]t=(\d+)/)?.[1];
    const title = decodeEntities(match[2].replace(/<[^>]+>/g, ""));
    if (!topicId || !title) continue;
    books.push({
      id: `oz${topicId}`,
      title: title.trim(),
      authors: [],
      subjects: ["Browse only"],
      description: "eBookoz forum topic — downloads need a free account.",
    });
  }
  return books.slice(offset);
}

export async function ebookozEpub(id: string): Promise<ArrayBuffer> {
  void id;
  throw new Error("eBookoz is browse-only in Pier: its file attachments require a site account.");
}

/* ------------------------------ dispatch tables ----------------------------- */

export type FmhySearch = (
  term: string,
  offset: number,
  signal?: AbortSignal,
) => Promise<OpenBook[]>;
export type FmhyEpub = (id: string) => Promise<ArrayBuffer>;

/** What each FMHY kind can do. `browseOnly` sources list topics but never open a reader. */
export const FMHY_CAPABILITIES: Record<FmhyKind, { search: boolean; browse: boolean }> = {
  bdebooks: { search: true, browse: false },
  ebookoz: { search: false, browse: true },
  manybooks: { search: true, browse: true },
};

export function fmhySearchFor(kind: FmhyKind): FmhySearch | null {
  switch (kind) {
    case "bdebooks":
      return bdebooksSearch;
    case "manybooks":
      return manybooksSearch;
    default:
      return null; // ebookoz is browse-only
  }
}

export async function fmhyEpubFor(kind: FmhyKind, id: string): Promise<ArrayBuffer> {
  switch (kind) {
    case "bdebooks":
      return bdebooksEpub(id);
    case "manybooks":
      return manybooksEpub(id);
    default:
      return ebookozEpub(id); // always throws the browse-only message
  }
}
