import { useEffect, useRef, useState } from "react";
import { Button, Dialog } from "@/components/studio";
import { effectiveBinding, formatBindingForDisplay, isBindingSet } from "@/lib/hotkeys";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import {
  unpackNotes,
  type NotesBundle,
  type NotesPlace,
  type NotesSet,
} from "@/lib/together/notes";
import {
  removeNotes,
  saveNotes,
  useNotes,
  type NotesWindow as Shown,
} from "@/lib/together/notes-store";
import { useView } from "@/lib/view";
import { FIELD, LABEL } from "@/views/together/together-parts";
import { NotesShare } from "./notes-share";

/** The largest file of notes is far smaller; anything bigger is not one. */
const FILE_BYTES = 200_000;
const LIST_STEP = 20;

/** Notes a friend sent, and one's own to send. What a friend wrote stays unread until its moment. */
export function NotesWindow({ shown, onClose }: { shown: Shown; onClose: () => void }) {
  const t = useT();
  const sets = useNotes();
  const { settings } = useSettings();
  const key = effectiveBinding("playerNotes", settings.hotkeys ?? {});
  const [got, setGot] = useState<NotesBundle | null>(shown.bundle);
  const [bad, setBad] = useState(!!shown.unreadable);
  const [text, setText] = useState("");
  const [added, setAdded] = useState<NotesBundle | null>(null);
  const [sure, setSure] = useState<NotesSet | null>(null);
  const [most, setMost] = useState(LIST_STEP);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setGot(shown.bundle);
    setBad(!!shown.unreadable);
    setAdded(null);
  }, [shown]);

  const read = (value: string) => {
    if (!value.trim()) return;
    const bundle = unpackNotes(value);
    setGot(bundle);
    setAdded(null);
    setBad(!bundle);
    if (bundle) setText("");
  };
  const pick = async (one: File | undefined) => {
    if (!one) return;
    read(one.size > FILE_BYTES ? "?" : await one.text().catch(() => "?"));
  };

  return (
    <Dialog title={t("Notes from friends")} onClose={onClose} width={520}>
      <div className="flex flex-col gap-6 pt-1">
        {got ? (
          <section className="flex items-center gap-3" aria-live="polite">
            <div className="min-w-0 flex-1">
              <p className="break-words text-[17px] font-semibold leading-6 text-ink">
                <Title of={got} />
              </p>
              <p className="text-[15px] leading-6 text-ink-muted">
                {t("Notes from {name}: {n}", { n: got.notes.length, name: got.by })}
              </p>
            </div>
            <Button
              variant="primary"
              autoFocus
              onClick={() => {
                saveNotes(got, got.notes);
                setAdded(got);
                setGot(null);
              }}
            >
              {t("Add")}
            </Button>
          </section>
        ) : added ? (
          <section className="flex items-center gap-3" aria-live="polite">
            <p className="min-w-0 flex-1 text-[15px] leading-6 text-ink">
              {t("Added. They show while you watch {title}.", { title: added.title })}
            </p>
            <OpenTitle of={added} onClose={onClose} />
          </section>
        ) : (
          <section className="flex flex-col gap-2">
            <label className="flex flex-col gap-1.5">
              <span className={LABEL}>{t("A friend’s link")}</span>
              <input
                value={text}
                data-tv-text-field=""
                onChange={(e) => {
                  setBad(false);
                  // A pasted link needs no button.
                  if (unpackNotes(e.target.value)) read(e.target.value);
                  else setText(e.target.value);
                }}
                onKeyDown={(e) => e.key === "Enter" && read(text)}
                placeholder="harbor://notes"
                dir="ltr"
                className={FIELD}
              />
            </label>
            {bad && (
              <p role="alert" className="text-[14px] leading-5 text-danger">
                {t("There are no notes in that.")}
              </p>
            )}
            <input
              ref={file}
              type="file"
              accept=".txt,text/plain"
              className="hidden"
              onChange={(e) => {
                void pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button
              size="sm"
              className="self-start text-[13px]"
              onClick={() => file.current?.click()}
            >
              {t("Open a file")}
            </Button>
          </section>
        )}

        {sets.length === 0 ? (
          isBindingSet(key) && (
            <p className="text-[15px] leading-6 text-ink-muted">
              {t("While a title plays, press {key} to leave a note at that moment.", {
                key: formatBindingForDisplay(key),
              })}
            </p>
          )
        ) : (
          <ul className="flex flex-col gap-5">
            {sets.slice(0, most).map((set) => {
              const mine = set.notes.filter((note) => note.mine).length;
              const theirs = set.notes.length - mine;
              return (
                <li
                  key={`${set.ids[0]}-${set.season}-${set.episode}`}
                  className="flex flex-col gap-2"
                >
                  <div>
                    <p className="break-words text-[15px] font-medium leading-6 text-ink">
                      <Title of={set} />
                    </p>
                    <p className="text-[14px] leading-5 text-ink-muted">
                      {[
                        mine > 0 && t("{n} from you", { n: mine }),
                        theirs > 0 && t("{n} from friends", { n: theirs }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {mine > 0 && <NotesShare set={set} />}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-[13px]"
                      onBlur={() => setSure(null)}
                      onClick={() => {
                        if (sure === set) removeNotes(set, () => true);
                        setSure(sure === set ? null : set);
                      }}
                    >
                      {sure === set ? t("Remove?") : t("Remove")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {sets.length > most && (
          <Button
            size="sm"
            variant="ghost"
            className="self-start text-[13px]"
            onClick={() => setMost((n) => n + LIST_STEP)}
          >
            {t("Show more")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

function Title({ of }: { of: NotesPlace & { title: string } }) {
  const t = useT();
  return (
    <>
      {of.title || t("Untitled")}
      {of.episode !== null && (
        <span className="text-ink-muted">
          {" "}
          {t("S{season} · E{episode}", {
            season: of.season ?? 1,
            episode: String(of.episode).padStart(2, "0"),
          })}
        </span>
      )}
    </>
  );
}

function OpenTitle({ of, onClose }: { of: NotesBundle; onClose: () => void }) {
  const t = useT();
  const { openMeta, player } = useView();
  // It would leave the title that is playing.
  if (player) return null;
  return (
    <Button
      variant="primary"
      onClick={() => {
        onClose();
        openMeta({
          id: of.ids[0],
          type: of.episode === null ? "movie" : "series",
          name: of.title,
        });
      }}
    >
      {t("Open title")}
    </Button>
  );
}
