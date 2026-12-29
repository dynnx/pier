import { applyRoster, readLocalRoster } from "@/lib/profile-sync/roster-store";
import {
  canonical,
  look,
  merge,
  noteKnown,
  ownerOf,
  pick,
  readItems,
  type SyncBook,
  type SyncItems,
  type SyncLine,
} from "@/lib/tv-link/sync";
import { pinIsElsewhere } from "@/lib/pin-needed";
import type { BookShelf } from "@/lib/tv-link/book-store";
import type { MangaShelf } from "@/lib/tv-link/manga";
import type { OwnShelf } from "@/lib/tv-link/own-store";
import type { TitleArtShelf } from "@/lib/tv-link/title-art-shelf";
import type { WatchedShelf } from "@/lib/tv-link/watched-store";
import {
  incoming,
  momentsOf,
  parseFile,
  secretKey,
  withNews,
  writeFile,
  type CloudFile,
} from "./document";
import { LIBRARY_MAX, mergeLibrary } from "./library";
import { CloudError, ROSTER_FILE, type GitHub, type GistFile } from "./github";
import { CloudSeal, readEnvelope, SEAL_CHECK_FILE, sealedFileName } from "./seal";
import { gitHubAbout } from "./github-time";
import { askRound } from "./ask-everywhere";
import { syncRoster } from "./roster";
import { loadRosterBook, noteLocks, saveRosterBook } from "./roster-shelf";

/** The choices of the profile that is open, kept in the same book as for a paired iPhone. */
export type CloudProfileHost = {
  pid: () => string;
  /** False for a child, while nobody is chosen, and while a profile is still opening. */
  steady: () => boolean;
  lines: readonly SyncLine[];
  book: () => SyncBook;
  save: (book: SyncBook) => void;
  /** Keys, sign-ins, PINs and addons. Absent where there are none. */
  sealed?: SealedHost;
  /** The manga followed and how far each was read. Too many titles for the book of choices. */
  library?: () => MangaShelf | null;
  /** The watched ticks. Every app reads and writes them the same way: tools/parity/KEYS.md. */
  watched?: () => WatchedShelf | null;
  /** The saved books and the place in them, by the names of tools/parity/KEYS.md. */
  books?: () => BookShelf | null;
  /** Reminders, scores and collections, in a file of their own: tools/parity/KEYS.md. */
  own?: () => OwnShelf | null;
  /** The pictures chosen for titles, and the small copies of own ones: tools/parity/KEYS.md. */
  art?: () => TitleArtShelf | null;
};

/** The sealed half, the same book a paired iPhone gets its keys from. */
export type SealedHost = {
  /** False until the stored keys have been read, when a missing key would look removed. */
  ready: () => boolean;
  lines: readonly SyncLine[];
  book: () => SyncBook;
  save: (book: SyncBook) => void;
};

/** The sync passphrase's key, when it has been entered on this device. */
export type SealOptions = {
  seal: CloudSeal;
  /** The passphrase was changed on another device: this key opens nothing any more. */
  onChanged: () => void;
  /** Null when all is well. */
  onProblem: (problem: "unopenable" | null) => void;
};

export type RoundOptions = {
  github: GitHub;
  token: string;
  gist: string | null;
  onGist: (id: string | null) => void;
  profile: CloudProfileHost | null;
  activeId: () => string | null;
  now: () => number;
  newId: () => string;
  /** This device's name, for what the others are asked about. */
  device?: string;
  /** False once this round no longer matters, such as after signing out. */
  wanted: () => boolean;
  seal?: SealOptions | null;
  /** Another device said whether all of them ask who's watching. */
  onAskWho?: (on: boolean) => void;
};

const ART = "theme.art|";
const ROUNDS_MAX = 3;

/** Reads, adds up and writes back. True when all of the open profile went along. */
export async function cloudRound(options: RoundOptions): Promise<boolean> {
  const { github, token, onGist, wanted } = options;
  let id = options.gist;
  for (let round = 0; round < ROUNDS_MAX; round++) {
    let gist = id ? await github.read(token, id) : null;
    if (!gist) {
      id = await github.find(token);
      gist = id ? await github.read(token, id) : null;
    }
    if (!wanted()) return false;
    onGist(gist?.id ?? null);
    const read = gist?.files ?? new Map<string, GistFile>();
    const { files, whole, syncId, arrived } = addUp(read, options);
    const { seal, profile } = options;
    if (seal && whole && syncId && profile?.sealed?.ready())
      Object.assign(files, await sealedRound(read, seal, syncId, profile, options));
    if (!wanted()) return false;
    if (gist && Object.keys(files).length === 0) return whole;
    if (!gist) {
      // Found again by this name, so never made without it.
      const made = await github.create(token, { [ROSTER_FILE]: emptyFile(), ...files });
      arrived();
      if (wanted()) onGist(made);
      return whole;
    }
    if (await github.write(token, gist.id, files)) {
      arrived();
      return whole;
    }
    id = null;
  }
  // Nothing was kept, so nobody may take it for done.
  throw new CloudError("offline", "GitHub did not keep the sync file");
}

const emptyFile = (): string => writeFile({ rest: {}, items: {} });

/** Everything between reading and writing, in one go, so nothing can change in between. */
function addUp(
  files: Map<string, GistFile>,
  options: RoundOptions,
): {
  files: Record<string, string>;
  whole: boolean;
  syncId: string | null;
  /** To be called once the files are on GitHub. */
  arrived: () => void;
} {
  const now = options.now();
  const today = options.github.today(now);
  const read = (name: string) => parseFile(files.get(name)?.text);
  const out: Record<string, string> = {};
  const put = (name: string, file: CloudFile, news: SyncItems, max?: number): void => {
    const next = withNews(file, news, today, false, max);
    if (next) out[name] = writeFile(next);
  };

  const rosterFile = read(ROSTER_FILE);
  const people = loadRosterBook();
  const sealed = files.has(SEAL_CHECK_FILE);
  const isNews = people.passphrase !== sealed;
  people.passphrase = sealed;
  const local = readLocalRoster();
  const listed = incoming(rosterFile);
  const ask = askRound(listed);
  const roster = syncRoster(people, local, listed, {
    now,
    activeId: options.activeId(),
    newId: options.newId,
    device: options.device,
    time: gitHubAbout(),
  });
  put(ROSTER_FILE, rosterFile, { ...roster.news, ...ask.news });

  const { profile } = options;
  // Of a profile whose PIN is still to be given nothing comes here but its card.
  const shut = (roster.apply?.replaceWith ?? local).some(
    (one) => one.id === profile?.pid() && pinIsElsewhere(one),
  );
  const syncId = profile?.steady() && !shut ? people.ids[profile.pid()] : undefined;
  const removed = syncId !== undefined && people.items[`profile|${syncId}`]?.v === null;
  let given: (() => void) | null = null;
  let wrote: (() => void) | null = null;
  if (profile && syncId && !removed) {
    const choices = { name: `profile.${syncId}.json`, file: read(`profile.${syncId}.json`) };
    const art = { name: `art.${syncId}.json`, file: read(`art.${syncId}.json`) };
    const follows = { name: `manga.${syncId}.json`, file: read(`manga.${syncId}.json`) };
    const places = { name: `manga-read.${syncId}.json`, file: read(`manga-read.${syncId}.json`) };
    const books = { name: `books.${syncId}.json`, file: read(`books.${syncId}.json`) };
    const own = { name: `own.${syncId}.json`, file: read(`own.${syncId}.json`) };
    const seen = { name: `watched.${syncId}.json`, file: read(`watched.${syncId}.json`) };
    const covers = { name: `covers.${syncId}.json`, file: read(`covers.${syncId}.json`) };
    const pictures = { name: `pictures.${syncId}.json`, file: read(`pictures.${syncId}.json`) };
    given = () => {
      const theirs = {
        ...keep(incoming(choices.file), (key) => !key.startsWith(ART)),
        ...keep(incoming(art.file), (key) => key.startsWith(ART)),
      };
      const moments = { ...momentsOf(art.file), ...momentsOf(choices.file) };
      const news = syncChoices(profile, theirs, { now, today }, moments);
      const book = profile.book();
      wrote = () => {
        // Someone else may have opened their profile while it was written.
        if (profile.book() === book && noteKnown(book, profile.lines, "cloud", news))
          profile.save(book);
      };
      put(
        choices.name,
        choices.file,
        keep(news, (key) => !key.startsWith(ART)),
      );
      put(
        art.name,
        art.file,
        keep(news, (key) => key.startsWith(ART)),
      );
      const ticks = profile.watched?.()?.round(seen.file.items, now);
      if (ticks) put(seen.name, seen.file, ticks, LIBRARY_MAX);
      const reading = profile.books?.()?.round(readItems(books.file.items, LIBRARY_MAX), now);
      if (reading) put(books.name, books.file, reading, LIBRARY_MAX);
      const mine = profile.own?.()?.round(readItems(own.file.items, LIBRARY_MAX), now);
      if (mine) put(own.name, own.file, mine, LIBRARY_MAX);
      const chosen = profile.art?.()?.round(
        {
          covers: readItems(covers.file.items, LIBRARY_MAX),
          pictures: readItems(pictures.file.items, LIBRARY_MAX),
        },
        now,
      );
      if (chosen) {
        put(covers.name, covers.file, chosen.covers, LIBRARY_MAX);
        put(pictures.name, pictures.file, chosen.pictures, LIBRARY_MAX);
      }
      const shelf = profile.library?.();
      if (!shelf) return;
      const manga = mergeLibrary(shelf, { f: follows.file, r: places.file }, now, today);
      put(follows.name, follows.file, manga.f, LIBRARY_MAX);
      put(places.name, places.file, manga.r, LIBRARY_MAX);
    };
  }

  // Only now that every file could be read does anything change on this device.
  // The profiles before the book about them: closed in between, what was here before would look
  // like something new that somebody chose (BUG 50). Only who is locked comes first.
  if (roster.apply) {
    noteLocks(people.locked);
    applyRoster(roster.apply);
  }
  if (roster.changed || isNews) saveRosterBook(people);
  // Someone else's profile may be open now.
  if (!profile?.steady() || people.ids[profile.pid()] !== syncId) given = null;
  if (ask.follow && options.onAskWho) options.onAskWho(ask.follow());
  given?.();
  return {
    files: out,
    whole: given !== null,
    syncId: given && syncId ? syncId : null,
    arrived: () => {
      profile?.books?.()?.arrived();
      wrote?.();
    },
  };
}

/**
 * The open profile's sealed file: opened before adding up and sealed again after. Nothing is
 * written over that this key can't open, except a box sealed under a passphrase given up since.
 */
async function sealedRound(
  files: Map<string, GistFile>,
  options: SealOptions,
  syncId: string,
  profile: CloudProfileHost,
  round: RoundOptions,
): Promise<Record<string, string>> {
  const { seal } = options;
  const out: Record<string, string> = {};
  const check = files.get(SEAL_CHECK_FILE)?.text;
  if (check !== undefined) {
    if (!(await seal.opensCheck(check))) {
      options.onChanged();
      return out;
    }
  } else {
    // Nobody has one yet, or it was taken away: this one counts.
    out[SEAL_CHECK_FILE] = await seal.checkText();
  }

  const name = sealedFileName(syncId);
  const text = files.get(name)?.text;
  let file: CloudFile = { rest: {}, items: {} };
  const envelope = text === undefined ? null : readEnvelope(text);
  if (text !== undefined && (!envelope || seal.madeLike(envelope))) {
    const plain = await seal.open(text, name);
    try {
      if (!plain) throw new Error("unopenable");
      file = parseFile(new TextDecoder().decode(plain));
    } catch {
      options.onProblem("unopenable");
      return out;
    }
  }

  // Opening took a moment, in which someone may have switched profile or signed out.
  const pid = profile.pid();
  const host = profile.sealed;
  if (!host?.ready() || !profile.steady() || !round.wanted()) return {};
  if (loadRosterBook().ids[pid] !== syncId) return {};
  const now = round.now();
  const today = round.github.today(now);
  const owned = (key: string) => ownerOf(host.lines, key) !== undefined;
  const theirs = keep(readItems(file.items), owned);
  const news = syncChoices(
    { pid: profile.pid, steady: profile.steady, ...host },
    theirs,
    { now, today },
    momentsOf(file),
    owned,
  );
  options.onProblem(null);
  const next = withNews(file, news, today, true);
  if (next) out[name] = await seal.seal(writeFile(next), name);
  return out;
}

const keep = (items: SyncItems, wanted: (key: string) => boolean): SyncItems =>
  Object.fromEntries(Object.entries(items).filter(([key]) => wanted(key)));

function syncChoices(
  profile: CloudProfileHost,
  theirs: SyncItems,
  { now, today }: { now: number; today: number },
  moments: Record<string, number>,
  allowed: (key: string) => boolean = (key) => !secretKey(key),
): SyncItems {
  const { lines } = profile;
  const book = profile.book();
  look(book, lines, now);
  // Two devices that had a choice before they ever met say "long ago" for both. What is on
  // GitHub then wins, so that all of them end up with the same.
  for (const [key, item] of Object.entries(theirs)) {
    const held = book.items[key];
    if (!held || held.at !== item.at || ownerOf(lines, key)?.load) continue;
    if (canonical(held.v) !== canonical(item.v)) held.at = item.at - 1;
  }
  merge(book, lines, theirs, now, profile.save, today, "cloud");
  profile.save(book);

  const news: SyncItems = {};
  const known = { ...moments };
  for (let more = true; more;) {
    const part = pick(book, lines, known, allowed);
    for (const [key, item] of Object.entries(part.items)) {
      news[key] = item;
      known[key] = item.at;
    }
    more = part.more && Object.keys(part.items).length > 0;
  }
  return news;
}
