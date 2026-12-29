import { useRef, useState } from "react";
import { LanguageMenu, LanguageName } from "@/components/language-picker/language-picker";
import { useT, useUiLanguage } from "@/lib/i18n";
import { describe } from "@/lib/my-languages/catalog";
import {
  audioFollows,
  followAgain,
  subtitlesFollow,
  withLanguages,
} from "@/lib/my-languages/setting";
import { useSettings } from "@/lib/settings";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { ROW_ACTION } from "../kit";
import { Section, useSettingsActiveContext } from "../shared";
import { SRow } from "../ui";

const ICON_BUTTON =
  "grid h-10 w-10 shrink-0 place-items-center rounded-md text-ink-subtle transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:pointer-events-none disabled:opacity-0";

/** The one list that sources, sound, subtitles and trailers start from. */
export function MyLanguagesSection() {
  const t = useT();
  const ui = useUiLanguage();
  const { settings, update } = useSettings();
  const { setActive } = useSettingsActiveContext();
  const [open, setOpen] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const mine = settings.preferredLanguages ?? [];
  const change = (next: string[]) => update(withLanguages(settings, next));
  const move = (from: number, by: number) => {
    const next = [...mine];
    next.splice(from + by, 0, ...next.splice(from, 1));
    change(next);
  };
  const named = (list: string[]) =>
    list.map((l) => (l === "Original" ? t("Original") : describe(l, ui).local)).join(", ");
  const finer = [
    {
      id: "audio" as const,
      title: t("Sound"),
      follows: audioFollows(settings),
      list: settings.preferredAudioLangs ?? [],
      go: () => setActive("language", undefined, "audio"),
    },
    {
      id: "subtitles" as const,
      title: t("Subtitles"),
      follows: subtitlesFollow(settings),
      list: settings.preferredSubLangs ?? [],
      go: () => setActive("subtitles"),
    },
  ];
  return (
    <Section
      title={t("Languages I understand")}
      subtitle={t(
        "Pier picks sources, sound and subtitles in these languages, the first one first.",
      )}
    >
      <ol data-my-languages aria-label={t("Languages I understand")} className="flex flex-col">
        {mine.map((name, i) => {
          const language = describe(name, ui);
          return (
            <li
              key={name}
              className="flex min-h-14 items-center gap-4 border-b border-edge-soft/60 text-[16px] text-ink"
            >
              <span className="w-4 text-end text-[14px] tabular-nums text-ink-subtle">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">
                <LanguageName language={language} />
              </span>
              <span className="flex items-center">
                <button
                  type="button"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  aria-label={t("Move {language} earlier", { language: language.local })}
                  className={ICON_BUTTON}
                >
                  <ArrowUp size={17} />
                </button>
                <button
                  type="button"
                  disabled={i === mine.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label={t("Move {language} later", { language: language.local })}
                  className={ICON_BUTTON}
                >
                  <ArrowDown size={17} />
                </button>
                <button
                  type="button"
                  onClick={() => change(mine.filter((l) => l !== name))}
                  aria-label={t("Remove {language}", { language: language.local })}
                  className={ICON_BUTTON}
                >
                  <X size={17} />
                </button>
              </span>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-4 py-3">
        <button
          ref={add}
          type="button"
          data-add-language
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={ROW_ACTION}
        >
          <Plus size={16} />
          {t("Add language")}
        </button>
        {mine.length === 0 && (
          <p className="text-[15px] text-ink-muted">{t("Any language will do.")}</p>
        )}
        <LanguageMenu
          anchorRef={add}
          open={open}
          onClose={() => setOpen(false)}
          first={[]}
          without={mine}
          onPick={(l) => {
            setOpen(false);
            add.current?.focus({ preventScroll: true });
            if (l) change([...mine, l]);
          }}
        />
      </div>
      {finer.map(({ id, title, follows, list, go }) => (
        <SRow
          key={id}
          title={title}
          description={follows ? t("Same as above") : named(list)}
          trailing={
            <>
              {!follows && (
                <button
                  type="button"
                  onClick={() => update(followAgain(settings, id))}
                  className={ROW_ACTION}
                >
                  {t("Use the list above")}
                </button>
              )}
              <button type="button" onClick={go} className={ROW_ACTION}>
                {t("Choose separately")}
              </button>
            </>
          }
        />
      ))}
    </Section>
  );
}
