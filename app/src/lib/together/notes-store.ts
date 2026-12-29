import { useSyncExternalStore } from "react";
import { keepIfDamaged, persistCritical } from "@/lib/storage-recovery";
import {
  addNotes,
  dropNote,
  notesBody,
  readNotes,
  readPlace,
  samePlace,
  savedNotes,
  type FriendNote,
  type NotesBundle,
  type NotesPlace,
  type NotesSet,
} from "./notes";

/** The notes from friends of the open profile. A child's profile has none: `NotesHost` opens null. */
const KEY = "harbor.friendnotes.v1.";

/** The window with all notes, and what a friend sent if a link opened it. */
export type NotesWindow = { bundle: NotesBundle | null; unreadable?: boolean };

let profile: string | null = null;
let sets: NotesSet[] = [];
let playing: NotesPlace | null = null;
let shown: NotesWindow | null = null;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

export function openNotesOf(id: string | null): void {
  if (id === profile) return;
  profile = id;
  sets = [];
  if (id) {
    try {
      sets = savedNotes(JSON.parse(localStorage.getItem(KEY + id) ?? "[]"));
    } catch {
      // Damaged: kept beside the new ones on the next save.
    }
  } else shown = null;
  tell();
}

function put(next: NotesSet[]): boolean {
  if (!profile || next === sets) return false;
  sets = next;
  const key = KEY + profile;
  if (keepIfDamaged(key, Array.isArray)) persistCritical(key, JSON.stringify(sets));
  tell();
  return true;
}

export const allNotes = (): NotesSet[] => sets;

/** The title that is open in the player here. */
export function setPlaying(place: NotesPlace | null): void {
  playing = place;
}

export function saveNotes(
  place: NotesPlace & { title: string },
  notes: readonly FriendNote[],
): boolean {
  return !!profile && put(addNotes(sets, place, notes, Date.now()));
}

export function removeNotes(place: NotesPlace, drop: (note: FriendNote) => boolean): void {
  put(dropNote(sets, place, drop));
}

/** From the room. Only for what is on there or here, so nobody can fill the list with titles. */
export function receiveNotes(
  body: Record<string, unknown>,
  name: string,
  room: NotesPlace | null,
): boolean {
  const got = readNotes(body, name);
  const here = got && [playing, room].find((place) => place && samePlace(place, got));
  return !!here && saveNotes({ ...here, title: got.title }, got.notes);
}

const ASK_AGAIN_MS = 3_000;
const answered = new Map<string, number>();
/** Someone in the room has opened a title: one's own notes for it, or null. */
export function answerNotes(
  body: Record<string, unknown>,
  from: string,
  now = Date.now(),
): object | null {
  const place = body.ask === true ? readPlace(body) : null;
  const set = place && sets.find((one) => samePlace(one, place));
  if (!set?.notes.some((note) => note.mine)) return null;
  const asker = [from, set.ids[0], set.season, set.episode].join(" ");
  if (now - (answered.get(asker) ?? -Infinity) < ASK_AGAIN_MS) return null;
  if (answered.size > 100) answered.clear();
  answered.set(asker, now);
  return notesBody(set);
}

export function openNotesWindow(next: NotesWindow = { bundle: null }): void {
  shown = next;
  tell();
}
export function closeNotesWindow(): void {
  shown = null;
  tell();
}

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useNotes = (): NotesSet[] => useSyncExternalStore(listen, allNotes, allNotes);
const current = () => shown;
export const useNotesWindow = (): NotesWindow | null =>
  useSyncExternalStore(listen, current, current);
export const useMayHaveNotes = (): boolean =>
  useSyncExternalStore(
    listen,
    () => profile !== null,
    () => false,
  );

// The panel in the player, opened by its button, its key or the room's chat row.
let writing = false;
export function openNotePanel(open: boolean): void {
  if (writing === open) return;
  writing = open;
  tell();
}
export const toggleNotePanel = (): void => openNotePanel(!writing);
const isWriting = () => writing;
export const useNotePanel = (): boolean => useSyncExternalStore(listen, isWriting, isWriting);
