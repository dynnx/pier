import { Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NotesShare } from "@/components/notes/notes-share";
import {
  effectiveBinding,
  eventToBinding,
  isBindingSet,
  isPlayerHotkeyTarget,
  isTypingTarget,
} from "@/lib/hotkeys";
import { useT } from "@/lib/i18n";
import { isPlayerInteractionLocked } from "@/lib/player/interaction-lock";
import { getPlaybackPosition } from "@/lib/player/playback-clock";
import { useSettings } from "@/lib/settings";
import { registerChatHistoryDismiss } from "@/lib/together/chat-history-dismiss";
import { isReaction, NOTE_CHARS, NOTES_EACH, type FriendNote } from "@/lib/together/notes";
import {
  openNotePanel,
  openNotesWindow,
  removeNotes,
  toggleNotePanel,
  useNotePanel,
} from "@/lib/together/notes-store";
import { REACTION_EMOJI } from "@/lib/together/protocol";
import { useFriendNotes, type TitledPlace } from "@/views/player/hooks/use-friend-notes";
import { fmtTime } from "./transport/transport-utils";

/** A friend's notes over the video, each at its moment, and the panel to write one's own. */
export function NotesLayer({
  place,
  playing,
  hidden,
  readOnly,
  right,
}: {
  place: TitledPlace;
  /** The title itself is on, not its loading screen. */
  playing: boolean;
  /** In the small window there is no room for them. */
  hidden: boolean;
  /** On the television they are only shown. */
  readOnly: boolean;
  /** The side the pictures of the people in the room leave free. */
  right: boolean;
}) {
  const open = useNotePanel();
  const { settings } = useSettings();
  const notes = useFriendNotes(place, playing);
  const key = effectiveBinding("playerNotes", settings.hotkeys ?? {});
  const canWrite = !readOnly && !hidden;

  useEffect(() => {
    if (!canWrite || !isBindingSet(key)) return;
    const onKey = (e: KeyboardEvent) => {
      if (eventToBinding(e) !== key || e.repeat || isTypingTarget(e)) return;
      if (isPlayerInteractionLocked() || !isPlayerHotkeyTarget(e)) return;
      e.preventDefault();
      toggleNotePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canWrite, key]);

  if (hidden) return null;
  return (
    <>
      {/* Below Subling's bar, whose buttons stay in sight. */}
      <div
        role="status"
        className={`pointer-events-none fixed top-36 z-30 flex w-[min(400px,calc(100vw-3rem))] flex-col gap-3 ${
          right ? "right-8 items-end" : "left-8 items-start"
        }`}
      >
        {notes.cards.map((note) => (
          <Card key={note.id} note={note} />
        ))}
      </div>
      {open && canWrite && <Panel notes={notes} place={place} />}
    </>
  );
}

function Card({ note }: { note: FriendNote }) {
  const big = isReaction(note.text);
  return (
    <figure
      className={`max-w-full animate-popover-in motion-reduce:animate-none ${
        big
          ? "flex flex-col items-center gap-1"
          : "rounded-2xl bg-[rgba(24,24,26,0.82)] px-5 py-3.5 shadow-[0_18px_45px_-20px_rgba(0,0,0,0.7)] backdrop-blur-xl"
      }`}
    >
      <blockquote
        dir="auto"
        className={
          big
            ? "text-[52px] leading-none drop-shadow-[0_2px_10px_rgba(0,0,0,0.6)]"
            : "break-words text-[19px] font-medium leading-[1.35] text-white"
        }
      >
        {note.text}
      </blockquote>
      <figcaption
        dir="auto"
        className={`truncate text-[14px] font-medium ${
          big ? "text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)]" : "mt-1 text-white/65"
        }`}
      >
        {note.by}
      </figcaption>
    </figure>
  );
}

function Panel({ notes, place }: { notes: ReturnType<typeof useFriendNotes>; place: TitledPlace }) {
  const t = useT();
  const [draft, setDraft] = useState("");
  // A note belongs to the moment its first letter was typed, not to when it was finished.
  const [at, setAt] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const before = useRef<Element | null>(document.activeElement);
  const close = () => openNotePanel(false);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    const back = before.current;
    const off = registerChatHistoryDismiss(close);
    return () => {
      off();
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    };
  }, []);

  const mine = notes.read.filter((note) => note.mine).length;
  const full = mine >= NOTES_EACH;
  const submit = () => {
    if (!draft.trim() || !notes.add(at ?? getPlaybackPosition(), draft)) return;
    setDraft("");
    setAt(null);
  };

  return (
    <section
      role="dialog"
      aria-label={t("Notes")}
      onKeyDown={(e) => {
        // The player's own keys must not act on what is typed here.
        if (e.key !== "Escape") return void e.stopPropagation();
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
      onWheel={(e) => e.stopPropagation()}
      className="fixed bottom-36 right-8 z-40 flex max-h-[min(520px,calc(100vh-14rem))] w-[min(380px,calc(100vw-3rem))] animate-popover-in flex-col gap-4 rounded-[20px] border border-white/10 bg-[rgba(24,24,26,0.94)] p-5 text-white shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl motion-reduce:animate-none"
    >
      <header className="flex items-center justify-between">
        <h2 className="text-[17px] font-semibold leading-6">{t("Notes")}</h2>
        <button
          type="button"
          aria-label={t("common.close")}
          onClick={close}
          className="-me-2 grid h-8 w-8 place-items-center rounded-full text-white/65 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <X size={16} aria-hidden />
        </button>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-col gap-3"
      >
        <div className="flex items-center gap-2 border-b border-white/20 pb-2 focus-within:border-white/60">
          <input
            ref={input}
            dir="auto"
            value={draft}
            disabled={full}
            onChange={(e) => {
              if (!draft && e.target.value) setAt(getPlaybackPosition());
              if (!e.target.value) setAt(null);
              setDraft(e.target.value);
            }}
            maxLength={NOTE_CHARS}
            aria-label={t("Write a note for this moment")}
            placeholder={t("Write a note for this moment")}
            className="min-w-0 flex-1 bg-transparent text-[16px] text-white !outline-none placeholder:text-white/45"
          />
          {at !== null && (
            <span className="shrink-0 text-[14px] tabular-nums text-white/65">{fmtTime(at)}</span>
          )}
          <button
            type="submit"
            aria-label={t("Leave note")}
            disabled={!draft.trim() || full}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-35"
          >
            <Send size={16} aria-hidden className="rtl:-scale-x-100" />
          </button>
        </div>
        <div role="group" aria-label={t("Reactions")} className="flex justify-between">
          {REACTION_EMOJI.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={emoji}
              disabled={full}
              onClick={() => void notes.add(getPlaybackPosition(), emoji)}
              className="grid h-9 w-9 place-items-center rounded-full text-[21px] transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-35 motion-reduce:hover:scale-100"
            >
              {emoji}
            </button>
          ))}
        </div>
      </form>

      {notes.read.length > 0 && (
        <ul className="-me-2 flex min-h-0 flex-col gap-3 overflow-y-auto pe-2 [scrollbar-width:thin]">
          {notes.read.map((note) => (
            <li key={note.id} className="flex items-start gap-3">
              <span className="w-[52px] shrink-0 pt-px text-[14px] tabular-nums leading-6 text-white/55">
                {fmtTime(note.at)}
              </span>
              <span dir="auto" className="min-w-0 flex-1 break-words text-[15px] leading-6">
                {note.text}
                {!note.mine && <span className="text-white/55"> {note.by}</span>}
              </span>
              <button
                type="button"
                aria-label={t("Remove note")}
                onClick={() => removeNotes(place, (one) => one.id === note.id)}
                className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white/45 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <X size={13} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {notes.ahead > 0 && (
        <p className="text-[14px] leading-5 text-white/65">
          {t("{n} more later on", { n: notes.ahead })}
        </p>
      )}
      <footer className="flex flex-col items-start gap-2">
        {mine > 0 && notes.set && <NotesShare set={notes.set} />}
        <button
          type="button"
          onClick={() => {
            close();
            openNotesWindow();
          }}
          className="rounded text-[14px] font-medium text-white/65 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          {t("Add a friend’s notes")}
        </button>
      </footer>
    </section>
  );
}
