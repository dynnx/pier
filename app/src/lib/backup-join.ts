// A restore only adds. What is here and not in the file stays, what is in both keeps its newer
// place or state, and what was taken off or unticked since comes back as something done now. What
// the file has as unticked is left out: it says nothing about today.

import { joinMore, joinsMore, leaveOutDamaged } from "./backup-join-more";
import type { EBook } from "./ebook/api";
import { BOOK_CHANGES_KEY, readBookChanges } from "./ebook/changes";
import { sharedBookName } from "./ebook/shared-name";
import { ownListKey, pierOwner } from "./own-lists";
import type { BookFlag } from "./tv-link/book-lines";

type Bag = Record<string, unknown>;
type Join = (file: unknown, own: unknown, now: number) => unknown;

const isBag = (value: unknown): value is Bag =>
  !!value && typeof value === "object" && !Array.isArray(value);
const timeOf = (value: unknown, field: string): number => {
  const at = isBag(value) ? value[field] : undefined;
  return typeof at === "number" && Number.isFinite(at) ? at : 0;
};
/** What tells one title, team, channel or recording from another. */
const idOf = (item: unknown): string | null => {
  if (typeof item === "string") return item;
  if (!isBag(item)) return null;
  const parts = [item.leagueKey, item.game, item.id ?? item.path ?? item.login];
  return parts.at(-1) === undefined ? null : JSON.stringify(parts);
};

function read(text: string | null | undefined): unknown {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
}

/** Those here, and then the ones only the file has. */
function byId(file: unknown[], own: unknown[]): unknown[] {
  const held = new Set(own.map(idOf));
  return [...own, ...file.filter((item) => !held.has(idOf(item)))];
}

/** Lists of titles or names, also when they are parts of something larger. */
const both: Join = (file, own) => {
  if (Array.isArray(file) && Array.isArray(own)) return byId(file, own);
  if (!isBag(file) || !isBag(own)) return isBag(own) || Array.isArray(own) ? own : file;
  const out: Bag = { ...file, ...own };
  for (const [name, was] of Object.entries(file)) {
    const held = own[name];
    if (Array.isArray(was) && Array.isArray(held)) out[name] = byId(was, held);
    else if (isBag(was) && isBag(held)) out[name] = { ...was, ...held };
  }
  return out;
};

/** Lists with titles in them. A list that gets titles back was changed now. */
const lists: Join = (file, own, now) => {
  if (!Array.isArray(file) || !Array.isArray(own)) return own;
  const saved = new Map(file.map((list) => [idOf(list), list as Bag]));
  const held = new Set(own.map(idOf));
  return [
    ...own.map((list: Bag) => {
      const was = saved.get(idOf(list));
      if (!was || !Array.isArray(was.items) || !Array.isArray(list.items)) return list;
      const [older, newer] =
        timeOf(was, "updatedAt") > timeOf(list, "updatedAt") ? [list, was] : [was, list];
      const [first, rest] = [newer.items, older.items] as unknown[][];
      const items = byId(rest, first);
      return items.length === first.length ? newer : { ...newer, items, updatedAt: now };
    }),
    ...file
      .filter((list) => !held.has(idOf(list)))
      .map((list) => ("updatedAt" in Object(list) ? { ...list, updatedAt: now } : list)),
  ];
};

/** By title, each with the time it was made. `back` gives one that returns the time of now. */
const byTime =
  (field: string, back = false): Join =>
  (file, own, now) => {
    if (!isBag(file) || !isBag(own)) return own;
    const out = { ...own };
    for (const [id, was] of Object.entries(file)) {
      if (!(id in own)) out[id] = back && isBag(was) ? { ...was, [field]: now } : was;
      else if (timeOf(was, field) > timeOf(own[id], field)) out[id] = was;
    }
    return out;
  };

/**
 * Continue Watching: the newest as well. One that came from an account of two people keeps where
 * this person was beside it, and of that the newest is kept too.
 */
const places: Join = (file, own, now) => {
  const out = byTime("t")(file, own, now);
  if (!isBag(file) || !isBag(own) || !isBag(out)) return out;
  const mine = (entry: unknown) =>
    isBag(entry) && isBag(entry.fromShared) ? entry.fromShared.own : entry;
  for (const [id, entry] of Object.entries(out)) {
    if (!isBag(entry) || !isBag(entry.fromShared) || !(id in own) || !(id in file)) continue;
    const [was, held] = [mine(file[id]), mine(own[id])];
    const newest = timeOf(was, "t") > timeOf(held, "t") ? was : held;
    out[id] = { ...entry, fromShared: { own: newest ?? null } };
  }
  return out;
};

/** The same for a list. What comes back goes first, as it is of now. */
const timedList =
  (field: string): Join =>
  (file, own, now) => {
    if (!Array.isArray(file) || !Array.isArray(own)) return own;
    const saved = new Map(file.map((item) => [idOf(item), item as unknown]));
    const held = new Set(own.map(idOf));
    return [
      ...file.filter((item) => !held.has(idOf(item))).map((item) => ({ ...item, [field]: now })),
      ...own.map((item) => {
        const was = saved.get(idOf(item));
        return timeOf(was, field) > timeOf(item, field) ? was : item;
      }),
    ];
  };

/** How many chapters were finished on each day. */
const days: Join = (file, own) =>
  isBag(file) && isBag(own)
    ? Object.fromEntries(
        Object.keys({ ...file, ...own }).map((day) => [
          day,
          Math.max(timeOf(file, day), timeOf(own, day)),
        ]),
      )
    : own;

/** Chats by their id, each as it was last. */
const chats: Join = (file, own) => {
  if (!Array.isArray(file) || !Array.isArray(own)) return own;
  const saved = new Map(file.map((chat) => [idOf(chat), chat as unknown]));
  return byId(file, own).map((chat) => {
    const was = saved.get(idOf(chat));
    return timeOf(was, "updatedAt") > timeOf(chat, "updatedAt") ? was : chat;
  });
};

const place: Join = (file, own) => {
  const moved = (at: unknown) => timeOf(at, "movedAt") || timeOf(at, "updatedAt");
  return moved(file) > moved(own) ? file : own;
};

const pair = (item: unknown): string =>
  isBag(item) ? JSON.stringify([item.id, item.season ?? null, item.episode ?? null]) : "";

/** What was watched last, one row for each film or episode and the newest first. */
const events: Join = (file, own) => {
  if (!Array.isArray(file) || !Array.isArray(own)) return own;
  const newest = [...own, ...file].sort((a, b) => timeOf(b, "at") - timeOf(a, "at"));
  const seen = new Set<string>();
  return newest.filter((item) => !seen.has(pair(item)) && seen.add(pair(item))).slice(0, 40);
};

/** Earlier orders of the add-ons. */
const orders: Join = (file, own) => {
  if (!Array.isArray(file) || !Array.isArray(own)) return own;
  const held = new Set(own.map((item) => timeOf(item, "at")));
  return [...own, ...file.filter((item) => !held.has(timeOf(item, "at")))]
    .sort((a, b) => timeOf(b, "at") - timeOf(a, "at"))
    .slice(0, 5);
};

/**
 * How far somebody is in a book. A mark has no time, so the one here stays. One that comes back
 * isn't sent to AniList, where it would replace a newer one.
 */
const bookMarks: Join = (file, own) => {
  if (!isBag(file) || !isBag(own)) return own;
  const back = Object.entries(file).filter(([id]) => !(id in own));
  return {
    ...Object.fromEntries(
      back.map(([id, mark]) => [
        id,
        isBag(mark) && mark.sync === "pending" ? { ...mark, sync: "local" } : mark,
      ]),
    ),
    ...own,
  };
};

/** What is hidden stays as it is here: the file would hide what was shown again since. */
const hidden: Join = (_file, own) => own;

/** The picture somebody chose last, for each kind of picture of a title. */
const chosen: Join = (file, own) => {
  if (!isBag(file) || !isBag(own)) return own;
  const out = { ...own };
  for (const [id, row] of Object.entries(file)) {
    const held = own[id];
    if (!isBag(row) || !isBag(held)) {
      out[id] = held ?? row;
      continue;
    }
    const at = (choice: unknown) => (Array.isArray(choice) ? Number(choice[1]) || 0 : 0);
    const newer = Object.entries(row).filter(([field, choice]) => at(choice) > at(held[field]));
    out[id] = { ...held, ...Object.fromEntries(newer) };
  }
  return out;
};

const STORES: Array<[RegExp, Join]> = [
  [/^harbor\.(customlists|collections|mangalists)\.(?!migrated)/, lists],
  [/^harbor\.localcw\.(private\.)?v1(\.|$)/, places],
  [/^harbor\.resume(\.private\.v1\..+)?$/, byTime("t")],
  [/^harbor\.playback-(history|online-source)\.v1(\.|$)/, byTime("savedAt")],
  [/^harbor\.watchevents\.v1(\.|$)/, events],
  [/^harbor\.watchedby\.v1$/, byTime("t")],
  [/^harbor\.watchedFlag\.(nuvio\.)?v[12](\.|$)/, both],
  [/^harbor\.moviewatched\.nuvio\./, both],
  [/^harbor\.hiddenepisodes\.v1$/, hidden],
  // About the ticks as they are here. What comes back from a file counts as ticked by the person.
  [/^harbor\.seen\.shared\.v1\./, hidden],
  [/^harbor\.addonOrderBackups$/, orders],
  [/^harbor\.title-art\.v1\./, chosen],
  [/^harbor\.ratings\.(?!imports)/, byTime("updatedAt", true)],
  [/^harbor\.mangaread\.v1(\.|$)/, timedList("updatedAt")],
  [/^harbor\.mangafav\.v1(\.|$)/, timedList("addedAt")],
  [/^harbor\.mangaread\.days\.v1(\.|$)/, days],
  [/^harbor\.books\.place\.v1(\.|$)/, byTime("at")],
  [/^harbor\.ebook\.resume\.v1\./, place],
  [/^harbor\.ebook\.tracking\.v1(\.|$)/, bookMarks],
  [
    /^harbor\.(watchlist|reminders|mangabookmarks|mangaread\.chapters|favorites|charfavorites)\.v1(\.|$)/,
    both,
  ],
  [/^harbor\.ebook\.(library|favorites|read-later|local-details|bookmarks|annotations)\.v1/, both],
  [/^harbor\.feed\.(saved|blocked)(\.|$)/, both],
  [/^harbor\.iptv\.(favorites\.v2|pins\.v1)$/, both],
  [/^harbor\.sports\.(favourites|esports-teams|drivers|live-alerts|reminders)\.v1$/, both],
  [/^harbor\.games\.(saved|collections|notes)\.v1/, both],
  [/^harbor\.assistant\.chats\.v1\./, chats],
  [/^harbor\.(queue\.(v1$|v2\.)|music\.listening-profiles\.v1$)/, both],
  [/^harbor\.(auto-download|dvr\.finished)\.v1$/, both],
  [/^harbor\.search\.recent(\.|$)/, both],
];

const BOOKS: Record<BookFlag, string> = {
  saved: "harbor.ebook.library.v1",
  fav: "harbor.ebook.favorites.v1",
  later: "harbor.ebook.read-later.v1",
};
const BOOKS_KNOWN = "harbor.books.known.v1.";

/**
 * A book that comes back is saved now, or the others would take it off again. That is for who is
 * open, and for who had it or took it off: a list that was everybody's makes nobody save it.
 */
function returningBooks(
  data: Record<string, string>,
  own: (key: string) => string | null,
  now: number,
): void {
  const owners = new Set<string>();
  for (const key of Object.keys(data)) {
    if (key === BOOK_CHANGES_KEY || key.startsWith(`${BOOK_CHANGES_KEY}.`)) delete data[key];
    for (const base of Object.values(BOOKS))
      if (key === base) owners.add("default");
      else if (key.startsWith(`${base}.`)) owners.add(key.slice(base.length + 1));
  }
  for (const owner of owners) {
    const log = readBookChanges(owner);
    const known = read(own(BOOKS_KNOWN + owner));
    for (const [flag, base] of Object.entries(BOOKS) as Array<[BookFlag, string]>) {
      const key = ownListKey(base, owner);
      const [file, held] = [read(data[key]), read(own(key))];
      if (!Array.isArray(file) || !Array.isArray(held)) continue;
      const here = new Set(held.map(idOf));
      for (const book of file as EBook[]) {
        if (typeof book?.id !== "string" || here.has(idOf(book))) continue;
        const name = sharedBookName(book);
        if (!name) continue;
        const theirs = owner === pierOwner() || log[name]?.[flag] || (isBag(known) && known[name]);
        if (theirs) log[name] = { ...log[name], [flag]: { on: true, at: now, by: owner } };
      }
    }
    if (Object.keys(log).length > 0)
      data[ownListKey(BOOK_CHANGES_KEY, owner)] = JSON.stringify(log);
  }
}

/** Where one was in a chapter goes with the place in the book. */
function chapterPlaces(data: Record<string, string>, own: (key: string) => string | null): void {
  const [resume, progress] = ["harbor.ebook.resume.v1.", "harbor.ebook.progress.v1."];
  const newer = Object.keys(data)
    .filter((key) => key.startsWith(resume))
    .filter((key) => {
      const held = read(own(key));
      return held === null || place(read(data[key]), held, 0) !== held;
    })
    .map((key) => `${progress}${key.slice(resume.length)}.`);
  for (const key of Object.keys(data)) {
    if (!key.startsWith(progress) || newer.some((book) => key.startsWith(book))) continue;
    data[key] = own(key) ?? data[key];
  }
}

/** A profile's marks are spread over several keys, which only make sense together. */
const EPISODES =
  /^harbor\.manual(?:un)?watched(?:\.(?:at|meta|fromremote|unsent))?\.v1(\.[^@]+)?(?:@.+)?$/;
const FILMS = /^harbor\.moviewatched(?:\.marks)?\.v1(\..+)?$/;

const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];
const plainFilm = (id: string) => id.replace(/^(movie|tmdb|series):/, "").trim();

function joinEpisodes(
  data: Record<string, string>,
  own: (key: string) => string | null,
  suffix: string,
  now: number,
): void {
  const key = (kind: string) => `harbor.${kind}.v1${suffix}`;
  const on = own(key("manualwatched"));
  const off = own(key("manualunwatched"));
  // Nothing was kept here yet, so the file is all there is.
  if (on === null && off === null) return;
  const ticked = new Set(names(read(on)));
  const back = names(read(data[key("manualwatched")])).filter((name) => !ticked.has(name));
  const returns = new Set(back);
  const without = (kind: string): string[] =>
    names(read(own(key(kind)))).filter((name) => !returns.has(name));
  const times = (kind: string): Bag => {
    const held = read(own(key(kind)));
    return isBag(held) ? { ...held } : {};
  };
  const [tickedAt, untickedAt] = [times("manualwatched.at"), times("manualunwatched.at")];
  for (const name of back) {
    tickedAt[name] = now;
    delete untickedAt[name];
  }
  const about = read(data[key("manualwatched.meta")]);
  data[key("manualwatched")] = JSON.stringify([...ticked, ...back]);
  data[key("manualunwatched")] = JSON.stringify(without("manualunwatched"));
  data[key("manualwatched.at")] = JSON.stringify(tickedAt);
  data[key("manualunwatched.at")] = JSON.stringify(untickedAt);
  data[key("manualwatched.fromremote")] = JSON.stringify(without("manualwatched.fromremote"));
  data[key("manualwatched.meta")] = JSON.stringify({
    ...(isBag(about) ? about : {}),
    ...times("manualwatched.meta"),
  });
  // Unticks that still have to reach an account, one list for each.
  for (const kept of Object.keys(data))
    if (kept.startsWith(key("manualunwatched.unsent"))) delete data[kept];
}

function joinFilms(
  data: Record<string, string>,
  own: (key: string) => string | null,
  suffix: string,
  now: number,
): void {
  const key = `harbor.moviewatched.v1${suffix}`;
  const marksKey = `harbor.moviewatched.marks.v1${suffix}`;
  const held = own(key);
  const marks = read(own(marksKey));
  if (held === null && marks === null) return;
  const ticked = names(read(held));
  const known = new Set(ticked.map(plainFilm));
  const back = names(read(data[key])).filter((id) => !known.has(plainFilm(id)));
  data[key] = JSON.stringify([...ticked, ...back]);
  data[marksKey] = JSON.stringify({
    ...(isBag(marks) ? marks : {}),
    ...Object.fromEntries(back.map((id) => [plainFilm(id), now])),
  });
}

/** Whether a restore joins this key with what is kept here, instead of replacing it. */
export const joins = (key: string): boolean =>
  key === BOOK_CHANGES_KEY ||
  key.startsWith(`${BOOK_CHANGES_KEY}.`) ||
  key.startsWith("harbor.ebook.progress.v1.") ||
  joinsMore(key) ||
  EPISODES.test(key) ||
  FILMS.test(key) ||
  STORES.some(([name]) => name.test(key));

/**
 * Joins the titles in `data`, which is what a restore is about to write, with those kept here.
 * Where `staysOwn` says so, what can't be joined stays as it is here.
 */
export function joinWithOwn(
  data: Record<string, string>,
  own: (key: string) => string | null,
  now = Date.now(),
  staysOwn: (key: string) => boolean = () => false,
): void {
  for (const key of Object.keys(data))
    if (staysOwn(key) && !joins(key) && own(key) !== null) delete data[key];
  leaveOutDamaged(
    data,
    own,
    (key) => EPISODES.test(key) || FILMS.test(key) || STORES.some(([name]) => name.test(key)),
  );
  const keys = Object.keys(data);
  const suffixes = (name: RegExp): Set<string> =>
    new Set(keys.flatMap((key) => (name.test(key) ? [name.exec(key)![1] ?? ""] : [])));
  joinMore(data, own);
  returningBooks(data, own, now);
  chapterPlaces(data, own);
  for (const suffix of suffixes(EPISODES)) joinEpisodes(data, own, suffix, now);
  for (const suffix of suffixes(FILMS)) joinFilms(data, own, suffix, now);
  for (const key of keys) {
    const join = STORES.find(([name]) => name.test(key))?.[1];
    const held = join ? read(own(key)) : null;
    if (join && held !== null) data[key] = JSON.stringify(join(read(data[key]), held, now));
  }
}
