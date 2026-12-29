import type { Meta } from "@/lib/cinemeta";
import type { PlayEpisode } from "@/lib/view";

/**
 * Where somebody met each word: the first line of every film, episode and book chapter a word was
 * in. Pier's own, on this device only and apart from Subling's words, whose format every Subling
 * and Pier app shares. A profile has its own, also while the profiles still share their words.
 */
export type MetPlace =
  | {
      kind: "video";
      title: Pick<Meta, "id" | "type" | "name" | "poster" | "background">;
      episode?: PlayEpisode;
    }
  | {
      kind: "book";
      book: { id: string; title: string; cover?: string };
      chapter: { id: string; title?: string };
    };

/** `pos`: seconds into a video, or how far into the chapter (0 to 1). `words`: key and spelling. */
export type MetLine = {
  pos: number;
  text: string;
  at: number;
  words: [key: string, spelling: string][];
};

export type Meeting = {
  id: string;
  place: MetPlace;
  pos: number;
  text: string;
  spelling: string;
  at: number;
};

type PlaceRow = {
  key: string;
  place: MetPlace;
  /** Last time something was met here. */
  last: number;
  words: Map<string, [line: number, spelling: string]>;
};
type LineRow = { key: string; lines: [pos: number, text: string, at: number][] };

export type VideoPlace = Extract<MetPlace, { kind: "video" }>;
/** How often each word is in the subtitles of a film or episode, for the level map (levels.ts). */
export type CountRow = {
  key: string;
  place: VideoPlace;
  last: number;
  total: number;
  words: [word: string, times: number][];
};
type Kept = "places" | "counts";

const NAME = "pier-words-met";
const MAX_PLACES = 400;
const MAX_LINES = 4000;
const MAX_TEXT = 200;
const SEP = "\n";

const placeId = (place: MetPlace): string =>
  place.kind === "book"
    ? `book:${place.book.id}:${place.chapter.id}`
    : `video:${place.title.id}:${place.episode?.season ?? ""}:${place.episode?.episode ?? ""}`;

/** Can a press lead back there? A file of this device or a site's video has no page to start from. */
export const canGoBack = (place: MetPlace): boolean =>
  place.kind === "book" || !/^(local|vod|iptv|game|url|torbox|magnet|https?):/.test(place.title.id);

let opened: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const ask = indexedDB.open(NAME, 1);
    ask.onupgradeneeded = () => {
      ask.result.createObjectStore("places", { keyPath: "key" });
      ask.result.createObjectStore("lines", { keyPath: "key" });
      ask.result.createObjectStore("counts", { keyPath: "key" });
    };
    ask.onsuccess = () => {
      const db = ask.result;
      db.onclose = () => (opened = null);
      db.onversionchange = () => {
        db.close();
        opened = null;
      };
      resolve(db);
    };
    ask.onerror = () => reject(ask.error);
  });
  opened.catch(() => (opened = null));
  return opened;
}

const answer = <T>(request: IDBRequest): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  });

const finished = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });

type Waiting = { place: MetPlace; lines: MetLine[] };
let waiting = new Map<string, Waiting>();
let timer: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<void> = Promise.resolve();
const FLUSH_MS = 5000;

// Pier is closed or put away: the last lines go in now.
globalThis.window?.addEventListener?.("pagehide", () => void flushMet());

/** A line somebody just saw. Written a few seconds later, together with the ones after it. */
export function noteMet(owner: string, lang: string, place: MetPlace, line: MetLine): void {
  if (!line.words.length || !line.text) return;
  const key = [owner, lang, placeId(place)].join(SEP);
  const held = waiting.get(key) ?? { place, lines: [] };
  held.lines.push({ ...line, text: line.text.slice(0, MAX_TEXT) });
  waiting.set(key, held);
  timer ??= setTimeout(() => void flushMet(), FLUSH_MS);
}

/** Writes what waits. Never fails: without room the words are simply not remembered. */
export function flushMet(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  const batch = waiting;
  waiting = new Map();
  if (batch.size)
    writing = writing
      .then(() => write(batch))
      .catch((error) => console.warn("[subling] where words were met could not be kept", error));
  return writing;
}

async function write(batch: Map<string, Waiting>): Promise<void> {
  written++;
  const db = await open();
  const tx = db.transaction(["places", "lines"], "readwrite");
  const done = finished(tx);
  const places = tx.objectStore("places");
  const texts = tx.objectStore("lines");
  await Promise.all(
    [...batch].map(async ([key, { place, lines }]) => {
      const [row, held] = await Promise.all([
        answer<PlaceRow | undefined>(places.get(key)),
        answer<LineRow | undefined>(texts.get(key)),
      ]);
      const words = row?.words ?? new Map<string, [number, string]>();
      const kept = held?.lines ?? [];
      let last = row?.last ?? 0;
      for (const line of lines) {
        last = Math.max(last, line.at);
        const fresh = line.words.filter(([word]) => !words.has(word));
        if (!fresh.length || kept.length >= MAX_LINES) continue;
        kept.push([line.pos, line.text, line.at]);
        for (const [word, spelling] of fresh)
          if (!words.has(word)) words.set(word, [kept.length - 1, spelling]);
      }
      places.put({ key, place, last, words } satisfies PlaceRow);
      texts.put({ key, lines: kept } satisfies LineRow);
    }),
  );
  await done;
  written++;
  for (const [owner, lang] of new Set([...batch.keys()].map((key) => key.split(SEP))))
    await makeRoom(owner, lang);
}

const under = (owner: string, lang: string): string => `${owner}${SEP}${lang}${SEP}`;

async function rows<T extends PlaceRow | CountRow = PlaceRow>(
  owner: string,
  lang: string,
  store: Kept = "places",
  from = "",
): Promise<T[]> {
  const db = await open();
  const start = under(owner, lang) + from;
  const range =
    typeof IDBKeyRange === "undefined" ? undefined : IDBKeyRange.bound(start, `${start}\uffff`);
  const all = await answer<T[]>(db.transaction(store).objectStore(store).getAll(range));
  return all.filter((row) => row.key.startsWith(start));
}

const STORES = ["places", "lines", "counts"];
async function remove(keys: string[], stores = STORES): Promise<void> {
  if (!keys.length) return;
  const tx = (await open()).transaction(stores, "readwrite");
  const done = finished(tx);
  for (const store of stores) for (const key of keys) tx.objectStore(store).delete(key);
  await done;
  written++;
}

async function makeRoom(owner: string, lang: string, store: Kept = "places"): Promise<void> {
  const tx = (await open()).transaction(store);
  const start = under(owner, lang);
  const keys = await answer<string[]>(tx.objectStore(store).getAllKeys());
  if (keys.filter((key) => key.startsWith(start)).length <= MAX_PLACES) return;
  const all = (await rows(owner, lang, store)).sort((a, b) => b.last - a.last);
  await remove(
    all.slice(MAX_PLACES).map((row) => row.key),
    store === "counts" ? ["counts"] : ["places", "lines"],
  );
}

/** Below this part of what is kept already, it is a file with only some of the lines. */
const FULL = 0.8;

export async function keepCount(
  owner: string,
  lang: string,
  place: VideoPlace,
  count: Pick<CountRow, "last" | "total" | "words">,
): Promise<void> {
  const key = [owner, lang, placeId(place)].join(SEP);
  const tx = (await open()).transaction("counts", "readwrite");
  const done = finished(tx);
  const store = tx.objectStore("counts");
  const held = await answer<CountRow | undefined>(store.get(key));
  const better = !held || count.total >= held.total * FULL;
  store.put({ ...(better ? count : held), last: count.last, key, place } satisfies CountRow);
  await done;
  await makeRoom(owner, lang, "counts");
}

/** Of every title, or only of these: a title's page doesn't read the whole store. */
export async function countsOf(
  owner: string,
  lang: string,
  only?: readonly string[],
): Promise<CountRow[]> {
  if (!only) return rows<CountRow>(owner, lang, "counts");
  const found = await Promise.all(
    [...new Set(only)].map(async (id) =>
      (await rows<CountRow>(owner, lang, "counts", `video:${id}:`)).filter(
        (row) => row.place.title.id === id,
      ),
    ),
  );
  return found.flat();
}

/** Every place these forms of a word were met in, the first meeting first. */
export async function journeyOf(owner: string, lang: string, forms: string[]): Promise<Meeting[]> {
  await flushMet();
  const found = (await rows(owner, lang)).filter((row) =>
    forms.some((form) => row.words.has(form)),
  );
  if (!found.length) return [];
  const texts = (await open()).transaction("lines").objectStore("lines");
  const meetings = await Promise.all(
    found.map(async (row): Promise<Meeting | null> => {
      const lines = (await answer<LineRow | undefined>(texts.get(row.key)))?.lines ?? [];
      // One line a place: the first with any of the forms.
      const [index, spelling] = forms
        .flatMap((form) => [row.words.get(form) ?? []])
        .filter((hit): hit is [number, string] => hit.length > 0)
        .sort((a, b) => a[0] - b[0])[0];
      const line = lines[index];
      if (!line) return null;
      const [pos, text, at] = line;
      return { id: row.key, place: row.place, pos, text, spelling, at };
    }),
  );
  return meetings.filter((one) => one !== null).sort((a, b) => a.at - b.at || a.pos - b.pos);
}

/** In how many places each of these words was met. Words met nowhere are left out. */
/**
 * Which places each word was met in. The Words page asks again whenever it draws its list, so the
 * last one stays until something is written.
 */
let written = 0;
let index: { of: string; places: Promise<Map<string, number[]>> } | null = null;
function placesOfWords(owner: string, lang: string): Promise<Map<string, number[]>> {
  const of = [owner, lang, written].join(SEP);
  if (index?.of === of) return index.places;
  const places = rows(owner, lang).then((all) => {
    const found = new Map<string, number[]>();
    all.forEach((row, i) => {
      for (const word of row.words.keys()) {
        const held = found.get(word);
        if (held) held.push(i);
        else found.set(word, [i]);
      }
    });
    return found;
  });
  index = { of, places };
  places.catch(() => (index = null));
  return places;
}

export async function metCounts(
  owner: string,
  lang: string,
  words: string[],
  formsOf: (word: string) => string[],
): Promise<Record<string, number>> {
  await flushMet();
  const places = await placesOfWords(owner, lang);
  const counts: [string, number][] = [];
  for (const word of words) {
    const met = new Set(formsOf(word).flatMap((form) => places.get(form) ?? []));
    if (met.size) counts.push([word, met.size]);
  }
  return Object.fromEntries(counts);
}

/** An owner's name, also with the account behind it: `nuvio-3` and `nuvio-3@…`. */
const belongs = (key: string, owner: string): boolean => key.startsWith(owner + SEP);

async function keysOf(owner: string): Promise<string[]> {
  const tx = (await open()).transaction(["places", "counts"]);
  const keys = await Promise.all(
    ["places", "counts"].map((store) => answer<string[]>(tx.objectStore(store).getAllKeys())),
  );
  return [...new Set(keys.flat())].filter((key) => belongs(key, owner));
}

/** The profile is deleted. */
export async function forgetMet(owner: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  for (const key of [...waiting.keys()]) if (belongs(key, owner)) waiting.delete(key);
  writing = writing
    .then(async () => remove(await keysOf(owner)))
    .catch((error) => console.warn("[subling] a profile's words could not be forgotten", error));
  await writing;
}

/** Two Nuvio profiles changed places. */
export async function swapMet(one: string, other: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  void flushMet();
  writing = writing
    .then(async () => {
      const db = await open();
      const [ones, others] = [await keysOf(one), await keysOf(other)];
      const tx = db.transaction(STORES, "readwrite");
      const done = finished(tx);
      for (const name of STORES) {
        const store = tx.objectStore(name);
        const move = (keys: string[], from: string, to: string) =>
          keys.map(async (key) => {
            const row = await answer<PlaceRow | LineRow | CountRow | undefined>(store.get(key));
            return () => row && store.put({ ...row, key: to + key.slice(from.length) });
          });
        const moves = await Promise.all([...move(ones, one, other), ...move(others, other, one)]);
        for (const key of [...ones, ...others]) store.delete(key);
        for (const put of moves) put();
      }
      await done;
      written++;
    })
    .catch((error) => console.warn("[subling] the words of two profiles could not change", error));
  await writing;
}
