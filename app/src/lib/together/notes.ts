import { carried, carry, plainText } from "./carry";
import { REACTION_EMOJI } from "./protocol";

/**
 * Notes from friends: a short line or a reaction left at one moment of a title, which shows when the
 * other person gets there and never before.
 *
 * In a room they travel with Watch Together. For a friend who watches later Pier has no server that
 * could keep them, so they go as a link or a small file, which holds the notes themselves.
 *
 * Everything here may have been written by a stranger, so `readNotes` is the only way in.
 */

/** Which film or episode. The ids are the ones everybody knows, because a friend's Pier may use another. */
export type NotesPlace = { ids: string[]; season: number | null; episode: number | null };
export type FriendNote = {
  id: string;
  /** Seconds into the title. */
  at: number;
  text: string;
  by: string;
  mine?: boolean;
};
export type NotesSet = NotesPlace & { title: string; saved: number; notes: FriendNote[] };
export type NotesBundle = NotesPlace & { title: string; by: string; notes: FriendNote[] };

export const NOTE_CHARS = 140;
export const NAME_CHARS = 32;
/** From one person in one title, and from everybody. */
export const NOTES_EACH = 40;
export const NOTES_ALL = 120;
export const TITLES_KEPT = 200;
/** What friends sent may take this much room in all; the oldest goes first. */
const FRIENDS_CHARS = 300_000;
/** Longer links get cut off on the way, so then only the file is offered. */
const LINK_CHARS = 6_000;
const LONGEST_S = 24 * 3600;
const PUBLIC_ID = /^(tt\d{5,12}|tmdb:(movie|tv):\d{1,10}|(kitsu|mal|anilist):\d{1,10})$/;

const whole = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 100_000
    ? value
    : null;

/** Null for a file of one's own, a live channel and anything else a friend's Pier can't recognise. */
export function notesPlace(
  ids: readonly unknown[],
  season?: unknown,
  episode?: unknown,
): NotesPlace | null {
  const known = ids.filter((id): id is string => typeof id === "string" && PUBLIC_ID.test(id));
  if (known.length === 0) return null;
  const at = { season: whole(season), episode: whole(episode) };
  return { ids: [...new Set(known)].slice(0, 3), ...(at.episode === null ? NO_EPISODE : at) };
}
const NO_EPISODE = { season: null, episode: null };

export const samePlace = (a: NotesPlace, b: NotesPlace): boolean =>
  a.season === b.season && a.episode === b.episode && a.ids.some((id) => b.ids.includes(id));

export const isReaction = (text: string): boolean =>
  (REACTION_EMOJI as readonly string[]).includes(text);

export function cleanNote(value: unknown, by: string): FriendNote | null {
  if (!value || typeof value !== "object") return null;
  const { id, at, text } = value as Record<string, unknown>;
  if (typeof id !== "string" || !/^[a-z0-9]{6,24}$/.test(id)) return null;
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0 || at > LONGEST_S) return null;
  const line = plainText(text, NOTE_CHARS);
  return line ? { id, at: Math.round(at * 10) / 10, text: line, by } : null;
}

export function newNote(at: number, text: string, by: string): FriendNote | null {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.slice(0, 20);
  const note = cleanNote({ id, at, text }, plainText(by, NAME_CHARS));
  return note && { ...note, mine: true };
}

export const readPlace = (body: Record<string, unknown>): NotesPlace | null =>
  Array.isArray(body.ids) ? notesPlace(body.ids.slice(0, 6), body.season, body.episode) : null;

/** `by`: who sent it, when Watch Together says so. A name inside the message is then ignored. */
export function readNotes(body: Record<string, unknown>, by?: string): NotesBundle | null {
  const place = readPlace(body);
  if (!place || !Array.isArray(body.notes)) return null;
  const name = plainText(by ?? body.by, NAME_CHARS) || "?";
  const notes = new Map<string, FriendNote>();
  for (const one of body.notes.slice(0, NOTES_EACH)) {
    const note = cleanNote(one, name);
    if (note && !notes.has(note.id)) notes.set(note.id, note);
  }
  if (notes.size === 0) return null;
  return { ...place, title: plainText(body.title, 160), by: name, notes: [...notes.values()] };
}

/** What goes out: only one's own notes, and nothing else about who left them. */
export function notesBody(
  set: NotesPlace & { title: string; notes: readonly FriendNote[] },
  ask = false,
): object {
  const { ids, season, episode, title } = set;
  const mine = set.notes.filter((note) => note.mine).slice(-NOTES_EACH);
  return {
    ...(ask && { ask }),
    ids,
    season,
    episode,
    title: plainText(title, 160),
    notes: mine.map(({ id, at, text }) => ({ id, at, text })),
  };
}

export const packNotes = (set: NotesSet, by: string): string =>
  carry("notes", { ...notesBody(set), by: plainText(by, NAME_CHARS) });

/** Null when it is too long for a link. */
export function notesLink(packed: string): string | null {
  const link = `harbor://notes?n=${packed}`;
  return link.length <= LINK_CHARS ? link : null;
}

export const isNotesLink = (url: string): boolean => /^harbor:\/\/notes(?:[/?]|$)/i.test(url);

/** From a link, a file, or a message somebody pasted with the link in the middle. */
export function unpackNotes(text: string): NotesBundle | null {
  const packed = /pier1\.notes\.[A-Za-z0-9_-]+/.exec(text.slice(0, 200_000))?.[0];
  const got = carried(packed);
  return got?.kind === "notes" ? readNotes(got.body) : null;
}

// ── Kept ─────────────────────────────────────────────────────────────────────────────────────────

/** Adds what is new. A note that is there already stays as it is, whoever sends one with its id. */
export function addNotes(
  sets: readonly NotesSet[],
  place: NotesPlace & { title: string },
  notes: readonly FriendNote[],
  now: number,
): NotesSet[] {
  const was = sets.find((set) => samePlace(set, place));
  const all = [...(was?.notes ?? [])];
  for (const note of notes) {
    if (all.some((one) => one.id === note.id)) continue;
    if (all.length >= NOTES_ALL) {
      const last = note.mine ? all.map((one) => !one.mine).lastIndexOf(true) : -1;
      if (last < 0) continue;
      all.splice(last, 1);
    }
    const theirs = all.filter((one) => !!one.mine === !!note.mine && one.by === note.by);
    if (theirs.length < NOTES_EACH) all.push(note);
  }
  if (was && all.every((one, i) => one === was.notes[i])) return sets as NotesSet[];
  if (all.length === 0) return sets as NotesSet[];
  const own = (one: NotesSet) => one.notes.some((note) => note.mine);
  const { ids, season, episode } = place;
  const set: NotesSet = {
    // A friend's word for which ids are one title is not taken once there is one's own.
    ids: !notes.some((note) => note.mine)
      ? (was?.ids ?? ids)
      : [...new Set([...ids, ...(was && own(was) ? was.ids : [])])].slice(0, 3),
    season,
    episode,
    title: was?.title || place.title,
    saved: now,
    notes: all.sort((a, b) => a.at - b.at),
  };
  return fit([set, ...sets.filter((one) => one !== was)]);
}

/** Newest first. One's own notes always stay; what friends sent goes when there is too much. */
function fit(sets: readonly NotesSet[]): NotesSet[] {
  let size = 0;
  let titles = 0;
  return sets.flatMap((set) => {
    const theirs = set.notes.filter((note) => !note.mine);
    if (theirs.length === 0) return [set];
    for (const note of theirs) size += note.text.length + note.by.length + 60;
    titles += 1;
    if (size <= FRIENDS_CHARS && titles <= TITLES_KEPT) return [set];
    const notes = set.notes.filter((note) => note.mine);
    return notes.length > 0 ? [{ ...set, notes }] : [];
  });
}

export function dropNote(
  sets: readonly NotesSet[],
  place: NotesPlace,
  drop: (note: FriendNote) => boolean,
): NotesSet[] {
  const from = sets.find((set) => set === place) ?? sets.find((set) => samePlace(set, place));
  return sets
    .map((set) => (set === from ? { ...set, notes: set.notes.filter((note) => !drop(note)) } : set))
    .filter((set) => set.notes.length > 0);
}

/** What was saved on this device, which can be damaged or from a later Pier. */
export function savedNotes(value: unknown): NotesSet[] {
  if (!Array.isArray(value)) return [];
  const sets: NotesSet[] = [];
  for (const one of value) {
    if (!one || typeof one !== "object" || !Array.isArray(one.ids) || !Array.isArray(one.notes))
      continue;
    const place = notesPlace(one.ids, one.season, one.episode);
    if (!place) continue;
    const notes = one.notes.slice(0, NOTES_ALL).flatMap((raw: Record<string, unknown> | null) => {
      const note = cleanNote(raw, plainText(raw?.by, NAME_CHARS) || "?");
      return note ? [raw?.mine === true ? { ...note, mine: true } : note] : [];
    });
    if (notes.length === 0) continue;
    const saved = typeof one.saved === "number" ? one.saved : 0;
    sets.push({ ...place, title: plainText(one.title, 160), saved, notes });
  }
  return sets;
}

// ── When they show ───────────────────────────────────────────────────────────────────────────────

/** A note that arrives this late after its moment still shows, for whoever is a little ahead. */
const LATE_S = 10;
/** Further between two looks is a jump, and what lies in between was not watched. */
const JUMP_S = 3;

/** Follows one viewing of one title. */
export class NoteWatch {
  private last: number | null = null;
  private furthest = -1;
  private shown = new Set<string>();

  /** The notes to show now that the title is at `now`. Each one once. */
  step(notes: readonly FriendNote[], now: number): FriendNote[] {
    if (!Number.isFinite(now) || now < 0) return [];
    const watched = this.last !== null && now >= this.last && now - this.last <= JUMP_S;
    // Where it begins, or lands after a jump, counts from that very moment.
    const from = watched ? this.last! : now;
    this.last = now;
    // Sliding along the bar to look around has not reached anything yet.
    if (watched) this.furthest = Math.max(this.furthest, now);
    const due = notes.filter(
      (note) => !note.mine && note.at <= now && note.at >= from && !this.shown.has(note.id),
    );
    for (const note of due) this.shown.add(note.id);
    return due;
  }

  /** A note that has just come in, for a moment that is already behind. */
  late(notes: readonly FriendNote[]): FriendNote[] {
    const now = this.last;
    if (now === null) return [];
    const due = notes.filter(
      (note) => !note.mine && note.at <= now && now - note.at <= LATE_S && !this.shown.has(note.id),
    );
    for (const note of due) this.shown.add(note.id);
    return due;
  }

  /** What may be read by now. The rest is only a number. */
  open(notes: readonly FriendNote[]): { read: FriendNote[]; ahead: number } {
    const read = notes.filter((note) => note.mine || note.at <= this.furthest);
    return { read, ahead: notes.length - read.length };
  }
}
