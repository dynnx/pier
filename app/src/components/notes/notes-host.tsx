import { lazy, Suspense, useEffect, useRef } from "react";
import { useActiveKid, useProfiles } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { carried, carry } from "@/lib/together/carry";
import { notesPlace } from "@/lib/together/notes";
import {
  answerNotes,
  closeNotesWindow,
  openNotesOf,
  receiveNotes,
  useNotesWindow,
} from "@/lib/together/notes-store";
import { useTogether } from "@/lib/together/provider";

const NotesWindow = lazy(() => import("./notes-window").then((m) => ({ default: m.NotesWindow })));

/** Keeps the notes of the open profile and takes in those of the room. A child's profile has none. */
export function NotesHost() {
  const { settings } = useSettings();
  const { activeProfile, pickerOpen } = useProfiles();
  const kid = useActiveKid();
  const { snapshot, onIncomingDraw, sendDraw } = useTogether();
  const shown = useNotesWindow();
  const profile = !settings.friendNotes || kid || pickerOpen ? null : (activeProfile?.id ?? "main");

  useEffect(() => openNotesOf(profile), [profile]);

  const room = useRef(snapshot);
  room.current = snapshot;
  useEffect(
    () =>
      onIncomingDraw((e) => {
        const got = carried(e.path);
        if (got?.kind !== "notes") return;
        const { participants, syncState } = room.current;
        if (!participants.some((one) => one.id === e.from)) return;
        const at = syncState?.episode;
        receiveNotes(
          got.body,
          e.name,
          notesPlace(
            [syncState?.mediaId, at?.imdbId],
            at?.imdbSeason ?? at?.season,
            at?.imdbEpisode ?? at?.episode,
          ),
        );
        const answer = answerNotes(got.body, e.from);
        if (answer) sendDraw("notes", "end", carry("notes", answer));
      }),
    [onIncomingDraw, sendDraw],
  );

  if (!profile || !shown) return null;
  return (
    <Suspense fallback={null}>
      <NotesWindow shown={shown} onClose={closeNotesWindow} />
    </Suspense>
  );
}
