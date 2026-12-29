import { sha256Hex } from "@/lib/digest";
import { safeFetch } from "@/lib/safe-fetch";
import { assertSafeUrl } from "@/lib/manga/plugins/host-http";
import { probeTags } from "@/lib/manga/plugins/probe";
import { disposeMangayomiSource, mangayomiPlugin } from "../mangayomi";
import {
  changeMangayomiSource,
  loadMangayomiSources,
  mangayomiSourcesKnown,
  mangayomiSourcesSync,
  saveMangayomiSource,
} from "./store";
import type { MangayomiIndexEntry, MangayomiSourceRecord } from "./types";

const FETCH_TIMEOUT = 20_000;
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;

function isJsLang(v: unknown): boolean {
  if (v === 1) return true;
  const s = String(v ?? "").toLowerCase();
  return s === "1" || s === "javascript" || s === "js";
}

function isDartLang(v: unknown): boolean {
  if (v === 0) return true;
  const s = String(v ?? "").toLowerCase();
  return s === "0" || s === "dart";
}

function codeLocation(o: Record<string, unknown>): string {
  const sc = typeof o.sourceCodeUrl === "string" ? o.sourceCodeUrl.trim() : "";
  if (sc) return sc;
  return typeof o.pkgPath === "string" ? o.pkgPath.trim() : "";
}

function looksManga(o: Record<string, unknown>): boolean {
  if (typeof o.itemType === "number") return o.itemType === 0;
  if (o.isManga === true) return true;
  if (o.isManga === false) return false;
  return true;
}

function isImportableEntry(o: Record<string, unknown>): boolean {
  if (typeof o.name !== "string" || !o.name) return false;
  if (typeof o.baseUrl !== "string" || !o.baseUrl) return false;
  const code = codeLocation(o);
  if (!code) return false;
  if (!looksManga(o)) return false;
  if (isDartLang(o.sourceCodeLanguage)) return false;
  if (isJsLang(o.sourceCodeLanguage)) return true;
  return !/\.dart(\?|#|$)/i.test(code);
}

function isJsEntry(v: unknown): v is MangayomiIndexEntry {
  return !!v && typeof v === "object" && isImportableEntry(v as Record<string, unknown>);
}

function entryArray(parsed: unknown): Record<string, unknown>[] {
  let raw: unknown[] = [];
  if (Array.isArray(parsed)) raw = parsed;
  else if (parsed && typeof parsed === "object") {
    const o = parsed as Record<string, unknown>;
    if (Array.isArray(o.sources)) raw = o.sources;
    else if (Array.isArray(o.mangayomiSources)) raw = o.mangayomiSources;
  }
  return raw.filter((e): e is Record<string, unknown> => !!e && typeof e === "object");
}

function pickLangId(
  ids: Record<string, unknown> | undefined,
  lang: string,
  baseId: string | number | undefined,
): string | number | undefined {
  const v = ids ? ids[lang] : undefined;
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim()) return v;
  if (baseId != null && String(baseId).trim()) return String(baseId) + "-" + lang;
  return undefined;
}

function normalizeEntry(o: Record<string, unknown>): MangayomiIndexEntry {
  const id = typeof o.id === "string" || typeof o.id === "number" ? o.id : undefined;
  const version =
    typeof o.version === "string" || typeof o.version === "number" ? String(o.version) : "0";
  const scl =
    typeof o.sourceCodeLanguage === "string" || typeof o.sourceCodeLanguage === "number"
      ? o.sourceCodeLanguage
      : 1;
  return {
    id,
    name: String(o.name ?? ""),
    lang: "",
    baseUrl: typeof o.baseUrl === "string" ? o.baseUrl : "",
    apiUrl: typeof o.apiUrl === "string" ? o.apiUrl : undefined,
    iconUrl: typeof o.iconUrl === "string" ? o.iconUrl : undefined,
    typeSource: typeof o.typeSource === "string" ? o.typeSource : undefined,
    itemType: typeof o.itemType === "number" ? o.itemType : 0,
    isManga: o.isManga === true ? true : undefined,
    pkgPath: typeof o.pkgPath === "string" ? o.pkgPath : undefined,
    version,
    sourceCodeUrl: codeLocation(o),
    sourceCodeLanguage: scl,
    isNsfw: o.isNsfw === true,
  };
}

function expandEntry(o: Record<string, unknown>): MangayomiIndexEntry[] {
  const base = normalizeEntry(o);
  const lang = typeof o.lang === "string" ? o.lang.trim() : "";
  if (lang) return [{ ...base, lang }];
  const langs = Array.isArray(o.langs)
    ? o.langs.filter((l): l is string => typeof l === "string" && !!l.trim())
    : [];
  if (langs.length) {
    const ids = o.ids && typeof o.ids === "object" ? (o.ids as Record<string, unknown>) : undefined;
    return langs.map((l) => ({ ...base, lang: l, id: pickLangId(ids, l, base.id) }));
  }
  return [{ ...base, lang: "all" }];
}

export function parseMangayomiIndex(parsed: unknown): MangayomiIndexEntry[] {
  const out: MangayomiIndexEntry[] = [];
  for (const raw of entryArray(parsed)) {
    if (!isJsEntry(raw)) continue;
    for (const e of expandEntry(raw)) out.push(e);
  }
  return out;
}

export async function fetchMangayomiIndex(url: string): Promise<MangayomiIndexEntry[]> {
  const target = assertSafeUrl(url);
  const res = await safeFetch(target, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
  if (!res.ok) throw new Error("index fetch failed: " + res.status);
  return parseMangayomiIndex(JSON.parse(await res.text()));
}

function fold32(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function entryId(entry: MangayomiIndexEntry, repoUrl: string): string {
  const rk = fold32(repoUrl);
  if (entry.id != null && String(entry.id).trim())
    return "my-" + rk + "-" + String(entry.id).trim();
  const slug = (entry.name + "-" + entry.lang)
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  const key = fold32(entry.sourceCodeUrl + "|" + entry.baseUrl + "|" + entry.lang);
  return "my-" + rk + "-" + (slug ? slug.slice(0, 48) + "-" : "") + key;
}

export function mangayomiEntryId(entry: MangayomiIndexEntry, repoUrl: string): string {
  return entryId(entry, repoUrl);
}

export function dedupeMangayomiVariants(entries: MangayomiIndexEntry[]): MangayomiIndexEntry[] {
  return dedupeVariants(entries);
}

function dedupeVariants(entries: MangayomiIndexEntry[]): MangayomiIndexEntry[] {
  const pref = ["en", "all", "multi", "en-us"];
  const groups = new Map<string, MangayomiIndexEntry[]>();
  for (const e of entries) {
    const key = `${e.name}|${e.baseUrl}|${e.sourceCodeUrl}`;
    const arr = groups.get(key) ?? [];
    arr.push(e);
    groups.set(key, arr);
  }
  const out: MangayomiIndexEntry[] = [];
  for (const group of groups.values()) {
    let pick = group[0];
    for (const p of pref) {
      const hit = group.find((e) => (e.lang || "").toLowerCase() === p);
      if (hit) {
        pick = hit;
        break;
      }
    }
    out.push(pick);
  }
  return out;
}

async function toRecord(
  entry: MangayomiIndexEntry,
  repoUrl: string,
): Promise<MangayomiSourceRecord> {
  const target = assertSafeUrl(new URL(entry.sourceCodeUrl, repoUrl).href);
  const res = await safeFetch(target, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
  if (!res.ok) throw new Error("source fetch failed: " + res.status);
  const source = await res.text();
  if (source.length > MAX_SOURCE_BYTES) throw new Error("source too large");
  return {
    id: entryId(entry, repoUrl),
    name: entry.name,
    lang: entry.lang,
    baseUrl: entry.baseUrl.replace(/\/+$/, ""),
    apiUrl: (entry.apiUrl ?? "").replace(/\/+$/, ""),
    iconUrl: typeof entry.iconUrl === "string" ? entry.iconUrl : undefined,
    version: String(entry.version ?? "0"),
    itemType: typeof entry.itemType === "number" ? entry.itemType : 0,
    isNsfw: entry.isNsfw === true,
    repoUrl,
    sourceCodeUrl: target,
    source,
    hash: await sha256Hex(source),
    enabled: true,
    hasTags: false,
  };
}

/** The copy already here, also when it came in under another language of the same file. */
function heldRecord(
  entry: MangayomiIndexEntry,
  repoUrl: string,
  among = mangayomiSourcesSync(),
) {
  const id = entryId(entry, repoUrl);
  const held = among.filter((r) => r.repoUrl === repoUrl);
  const exact = held.find((r) => r.id === id);
  if (exact) return exact;
  try {
    const script = new URL(entry.sourceCodeUrl, repoUrl).href;
    return held.find((r) => r.sourceCodeUrl === script);
  } catch {
    return undefined;
  }
}

const isHere = (id: string) => mangayomiSourcesSync().some((r) => r.id === id);

/** Keeps what was just downloaded, as the source stands by now. `prior` is how it stood when the
 * download began: one uninstalled since stays uninstalled, one switched off stays off, and one
 * that another update has reached first keeps that copy. Another language of the same file only
 * says whether a new one is on. */
async function keepRecord(
  record: MangayomiSourceRecord,
  prior: MangayomiSourceRecord | undefined,
  onlyBeside: string | undefined,
): Promise<void> {
  if (prior?.id === record.id || isHere(record.id))
    return changeMangayomiSource(record.id, (now) =>
      now.source === prior?.source ? { ...record, enabled: now.enabled } : null,
    );
  const beside = mangayomiSourcesSync().find((r) => r.id === prior?.id) ?? prior;
  await saveMangayomiSource({ ...record, enabled: beside?.enabled ?? true }, onlyBeside);
}

/** With `onlyBeside`, the id of one that was installed, it isn't kept once that one is gone. */
export async function installMangayomiSource(
  entry: MangayomiIndexEntry,
  repoUrl: string,
  onlyBeside?: string,
): Promise<MangayomiSourceRecord> {
  const prior = heldRecord(entry, repoUrl);
  const record = await toRecord(entry, repoUrl);
  record.hasTags = await probeTags(mangayomiPlugin(record));
  await keepRecord(record, prior, onlyBeside);
  // Its workers still run the code from before.
  disposeMangayomiSource(record.id);
  return record;
}

export async function importMangayomiRepo(
  url: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{ installed: number; failed: number }> {
  // Noted before the list is asked for: one uninstalled from here on is not a first install.
  const atStart = mangayomiSourcesKnown() ? mangayomiSourcesSync() : await loadMangayomiSources();
  const entries = dedupeVariants(await fetchMangayomiIndex(url));
  let installed = 0;
  let failed = 0;
  for (let i = 0; i < entries.length; i++) {
    try {
      const before = heldRecord(entries[i], url, atStart);
      // One uninstalled while it waited for its turn is left out.
      if (!before || isHere(before.id)) {
        // What is here in this version stays as it is.
        if (heldRecord(entries[i], url)?.version !== String(entries[i].version ?? "0"))
          await installMangayomiSource(entries[i], url, before?.id);
        installed++;
      }
    } catch {
      failed++;
    }
    onProgress?.(i + 1, entries.length);
  }
  return { installed, failed };
}
