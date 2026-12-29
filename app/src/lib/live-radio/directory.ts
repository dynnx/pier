import { isTauri } from "@tauri-apps/api/core";
import { safeFetchWithTimeout } from "@/lib/safe-fetch";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import {
  isAdultStation,
  isStationId,
  readStation,
  STATION_KINDS,
  type Station,
  type StationKind,
} from "./stations";

/**
 * The open station directory at radio-browser.info: free, no key, public domain. Its rules, all
 * kept here: ask for the list of servers and take any of them, go on to the next when one fails,
 * say which app is asking, and count a play only when a person presses Play.
 */
const DIRECTORY = "https://all.api.radio-browser.info";
const SERVERS_KEY = "harbor.radio-servers.v1";
const SERVERS_FOR = 24 * 60 * 60_000;
const ANSWER_FOR = 10 * 60_000;
const ANSWERS = 60;
const TIMEOUT = 6_000;
/** For all tries of one question together. Whoever pressed a station waits no longer than this. */
const TIMEOUT_IN_ALL = 11_000;
const TRIES = 3;
export const STATIONS_A_PAGE = 60;

export type StationSearch = {
  name?: string;
  country?: string;
  language?: string;
  kind?: StationKind;
};
export type StationPage = { stations: Station[]; more: boolean };
export type Choice = { id: string; count: number };

const SERVER = /^[a-z0-9-]+\.api\.radio-browser\.info$/;
const answers = new Map<string, { until: number; value: Promise<unknown> }>();
let servers: string[] | null = null;
let asking: Promise<string[]> | null = null;

async function ask(url: string, timeout = TIMEOUT): Promise<unknown> {
  // A browser names itself and refuses another name.
  const init: RequestInit = isTauri() ? { headers: { "User-Agent": "Pier" } } : {};
  const response = await safeFetchWithTimeout(url, init, timeout);
  if (!response.ok) throw new Error(`radio directory ${response.status}`);
  return response.json();
}

const shuffled = (list: string[]): string[] =>
  list
    .map((name) => ({ name, at: Math.random() }))
    .sort((a, b) => a.at - b.at)
    .map(({ name }) => name);

function savedServers(): string[] | null {
  try {
    const saved = JSON.parse(localStorage.getItem(SERVERS_KEY) ?? "null");
    const list = (saved.list as unknown[]).filter((name) => SERVER.test(String(name))) as string[];
    const age = Date.now() - saved.at;
    return list.length && age >= 0 && age < SERVERS_FOR ? list : null;
  } catch {
    return null;
  }
}

function findServers(): Promise<string[]> {
  servers ??= savedServers();
  if (servers) return Promise.resolve(servers);
  asking ??= ask(`${DIRECTORY}/json/servers`)
    .then((rows) => {
      const names = (Array.isArray(rows) ? rows : []).map((row) => String(row?.name));
      const list = shuffled([...new Set(names.filter((name) => SERVER.test(name)))]);
      if (!list.length) throw new Error("radio directory has no servers");
      servers = list;
      setItemWithRecovery(SERVERS_KEY, JSON.stringify({ at: Date.now(), list }));
      return list;
    })
    .finally(() => (asking = null));
  return asking;
}

/** The first server that answers. One that failed goes to the end for the rest of the visit. */
async function fromAnyServer(path: string): Promise<unknown> {
  const until = Date.now() + TIMEOUT_IN_ALL;
  const list = await findServers();
  let failure: unknown;
  for (const name of list.slice(0, TRIES)) {
    const left = until - Date.now();
    if (failure && left < 1_000) break;
    try {
      return await ask(`https://${name}${path}`, Math.min(TIMEOUT, Math.max(left, 1_000)));
    } catch (error) {
      failure = error;
      servers = [...(servers ?? list).filter((other) => other !== name), name];
    }
  }
  // They may all have moved: ask for the list again next time.
  servers = null;
  localStorage.removeItem(SERVERS_KEY);
  throw failure;
}

function get(path: string): Promise<unknown> {
  const held = answers.get(path);
  if (held && held.until > Date.now()) return held.value;
  const value = fromAnyServer(path);
  answers.delete(path);
  answers.set(path, { until: Date.now() + ANSWER_FOR, value });
  if (answers.size > ANSWERS) answers.delete(answers.keys().next().value!);
  value.catch(() => {
    if (answers.get(path)?.value === value) answers.delete(path);
  });
  return value;
}

const rowsOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const stationsOf = (value: unknown): Station[] => {
  const seen = new Set<string>();
  return rowsOf(value).flatMap((row) => {
    const station = readStation(row);
    if (!station || isAdultStation(station) || seen.has(station.id)) return [];
    seen.add(station.id);
    return [station];
  });
};

/** The most played stations that fit, one page at a time. */
export async function searchStations(search: StationSearch, page = 0): Promise<StationPage> {
  const query = new URLSearchParams({
    hidebroken: "true",
    order: "clickcount",
    reverse: "true",
    limit: String(STATIONS_A_PAGE),
    offset: String(page * STATIONS_A_PAGE),
  });
  const name = search.name?.trim().slice(0, 100);
  if (name) query.set("name", name);
  if (search.country) query.set("countrycode", search.country);
  if (search.language) {
    query.set("language", search.language);
    query.set("languageExact", "true");
  }
  const kind = STATION_KINDS.find((one) => one.id === search.kind);
  if (kind) query.set("tag", kind.find);
  const rows = rowsOf(await get(`/json/stations/search?${query}`));
  return { stations: stationsOf(rows), more: rows.length >= STATIONS_A_PAGE };
}

/** What the directory knows now of these stations. One that is missing is no longer in it. */
export async function stationsById(ids: readonly string[]): Promise<Station[]> {
  const known = [...new Set(ids)].filter(isStationId).sort();
  const found: Station[] = [];
  for (let at = 0; at < known.length; at += 50)
    found.push(
      ...stationsOf(await get(`/json/stations/byuuid?uuids=${known.slice(at, at + 50).join(",")}`)),
    );
  return found;
}

const LIST = "?order=stationcount&reverse=true&hidebroken=true&limit=300";

export async function stationCountries(): Promise<Choice[]> {
  const counts = new Map<string, number>();
  for (const row of rowsOf(await get(`/json/countries${LIST}`)) as Record<string, unknown>[]) {
    const id = String(row?.iso_3166_1).toUpperCase();
    if (/^[A-Z]{2}$/.test(id))
      counts.set(id, (counts.get(id) ?? 0) + (Number(row.stationcount) || 0));
  }
  return [...counts].map(([id, count]) => ({ id, count }));
}

/** By the directory's own name, which is what it wants back; `iso` gives the reader's word for it. */
export async function stationLanguages(): Promise<(Choice & { iso: string })[]> {
  const seen = new Set<string>();
  return (rowsOf(await get(`/json/languages${LIST}`)) as Record<string, unknown>[]).flatMap(
    (row) => {
      const id = typeof row?.name === "string" ? row.name.trim() : "";
      const iso = String(row?.iso_639 ?? "").toLowerCase();
      // People type languages by hand: only what is a real one, once.
      if (!id || !/^[a-z]{2,3}$/.test(iso) || seen.has(iso)) return [];
      seen.add(iso);
      return [{ id, iso, count: Number(row.stationcount) || 0 }];
    },
  );
}

/** Tells the directory that somebody listens, which is how it knows what is popular. */
export function countPlay(id: string): void {
  if (isStationId(id)) void fromAnyServer(`/json/url/${id}`).catch(() => {});
}
