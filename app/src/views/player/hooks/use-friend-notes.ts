import { useEffect, useMemo, useRef, useState } from "react";
import { getPlaybackPosition, subscribePlaybackClock } from "@/lib/player/playback-clock";
import { carry } from "@/lib/together/carry";
import {
  newNote,
  notesBody,
  notesPlace,
  NoteWatch,
  samePlace,
  type FriendNote,
  type NotesPlace,
  type NotesSet,
} from "@/lib/together/notes";
import {
  openNotePanel,
  saveNotes,
  setPlaying,
  useMayHaveNotes,
  useNotes,
} from "@/lib/together/notes-store";
import { useTogether } from "@/lib/together/provider";
import type { PlayerSrc } from "@/lib/view";

export type TitledPlace = NotesPlace & { title: string };

/** Which title the notes are for; null when there can't be any here. */
export function useNotesPlace(
  src: PlayerSrc,
  imdbId: string | null | undefined,
  live: boolean,
): TitledPlace | null {
  const may = useMayHaveNotes();
  const { meta, episode } = src;
  const season = episode?.imdbSeason ?? episode?.season;
  const number = episode?.imdbEpisode ?? episode?.episode;
  const place = useMemo(() => {
    const at = may && !live ? notesPlace([meta.id, imdbId], season, number) : null;
    return at && { ...at, title: meta.name };
  }, [may, live, meta.id, meta.name, imdbId, season, number]);
  useEffect(() => {
    setPlaying(place);
    if (!place) openNotePanel(false);
    return () => setPlaying(null);
  }, [place]);
  useEffect(() => () => openNotePanel(false), []);
  return place;
}

const NONE: FriendNote[] = [];
/** On screen at once; at a busy moment the older ones make room and stay in the list. */
const MOST = 3;
const stay = (note: FriendNote) => 5_000 + Math.min(5_000, note.text.length * 60);

/** Shows each note of `place` at its moment and passes one's own on to the room. */
export function useFriendNotes(place: TitledPlace, playing: boolean) {
  const { snapshot, displayName, sendDraw } = useTogether();
  const sets = useNotes();
  const set: NotesSet | undefined = sets.find((one) => samePlace(one, place));
  const notes = set?.notes ?? NONE;
  const latest = useRef({ notes, place });
  latest.current = { notes, place };

  const key = `${place.ids[0]}|${place.season}|${place.episode}`;
  const watch = useMemo(() => new NoteWatch(), [key]);
  const [cards, setCards] = useState<FriendNote[]>([]);
  const [ahead, setAhead] = useState(0);
  const timers = useRef(new Set<number>());

  const show = (due: FriendNote[]) => {
    if (due.length === 0) return;
    setCards((now) => [...now, ...due].slice(-MOST));
    for (const note of due) {
      const timer = window.setTimeout(() => {
        timers.current.delete(timer);
        setCards((now) => now.filter((one) => one !== note));
      }, stay(note));
      timers.current.add(timer);
    }
  };
  const showing = useRef(show);
  showing.current = show;

  useEffect(() => {
    const running = timers.current;
    return () => {
      for (const timer of running) window.clearTimeout(timer);
      running.clear();
      setCards([]);
    };
  }, [key]);

  // Before the first picture the clock can still be at the end of the title before.
  useEffect(() => {
    if (!playing) return;
    return subscribePlaybackClock(() => {
      const all = latest.current.notes;
      showing.current(watch.step(all, getPlaybackPosition()));
      setAhead(watch.open(all).ahead);
    });
  }, [watch, playing]);

  // Only what has just come in; the notes from before are for their own moment.
  const known = useRef<{ key: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    const before = known.current;
    known.current = { key, ids: new Set(notes.map((note) => note.id)) };
    setAhead(watch.open(notes).ahead);
    if (!playing || before?.key !== key) return;
    showing.current(watch.late(notes.filter((note) => !before.ids.has(note.id))));
  }, [notes, key, watch, playing]);

  const together = snapshot.state === "joined" && snapshot.participants.length > 1;
  const send = (some: readonly FriendNote[], ask = false) => {
    if (!together || (some.length === 0 && !ask)) return;
    const body = notesBody({ ...latest.current.place, notes: some }, ask);
    sendDraw("notes", "end", carry("notes", body));
  };
  const sending = useRef(send);
  sending.current = send;

  // On opening the title, on coming in late and after being cut off: gives one's own notes and
  // asks for the others'.
  const room = together ? snapshot.room : null;
  useEffect(() => {
    if (room) sending.current(latest.current.notes, true);
  }, [room, key]);

  const { read } = watch.open(notes);
  return {
    set,
    cards,
    read,
    ahead,
    add(at: number, text: string): boolean {
      const note = newNote(at, text, displayName);
      if (!note || !saveNotes(place, [note])) return false;
      sending.current([note]);
      return true;
    },
  };
}
