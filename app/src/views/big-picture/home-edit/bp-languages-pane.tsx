import { useState } from "react";
import { Plus } from "lucide-react";
import { useUiLanguage } from "@/lib/i18n";
import { describe } from "@/lib/my-languages/catalog";
import {
  audioFollows,
  followAgain,
  subtitlesFollow,
  withLanguages,
} from "@/lib/my-languages/setting";
import { useSettings } from "@/lib/settings";
import { useBpT } from "../bp-i18n";
import { BpLanguageMenu } from "../bp-language-menu";
import { BpsButton, BpsDialog, BpsMenuItem, BpsSettingsGroup, BpsSettingsRow } from "../studio";
import { BpArrangeList } from "./bp-arrange-list";
import { BpHomePane } from "./bp-home-pane";

/** Settings, Language, Languages I understand: the one list the computer keeps as well. */
export function BpLanguagesPane({ onBack }: { onBack: () => void }) {
  const t = useBpT();
  const ui = useUiLanguage();
  const { settings, update } = useSettings();
  const [adding, setAdding] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const [land, setLand] = useState<{ key: string; at: number } | null>(null);
  const mine = settings.preferredLanguages ?? [];
  const change = (next: string[]) => update(withLanguages(settings, next));
  const local = (name: string) => (name === "Original" ? t("Original") : describe(name, ui).local);
  const own = [
    {
      id: "audio" as const,
      title: t("Audio"),
      follows: audioFollows(settings),
      list: settings.preferredAudioLangs ?? [],
    },
    {
      id: "subtitles" as const,
      title: t("Subtitles"),
      follows: subtitlesFollow(settings),
      list: settings.preferredSubLangs ?? [],
    },
  ];
  return (
    <>
      <BpHomePane
        title={t("Languages I understand")}
        subtitle={t(
          "Pier picks sources, sound and subtitles in these languages, the first one first.",
        )}
        onBack={onBack}
        actions={
          <BpsButton
            icon={<Plus aria-hidden size={18} strokeWidth={2} />}
            restoreKey="languages:add"
            onSelect={() => setAdding(true)}
          >
            {t("Add language")}
          </BpsButton>
        }
      >
        {mine.length === 0 ? (
          <p className="text-[clamp(15px,2.2vh,24px)] text-ink-muted">
            {t("Any language will do.")}
          </p>
        ) : (
          <BpsSettingsGroup>
            <BpArrangeList
              list="languages"
              land={land}
              items={mine.map((name) => ({ key: name, title: local(name) }))}
              onPress={setAsked}
              onMove={(name, by) => {
                const from = mine.indexOf(name);
                const next = [...mine];
                next.splice(from + by, 0, ...next.splice(from, 1));
                change(next);
              }}
            />
          </BpsSettingsGroup>
        )}
        <BpsSettingsGroup>
          {own.map(({ id, title, follows, list }) => (
            <BpsSettingsRow
              key={id}
              title={title}
              value={follows ? t("Same as above") : list.map(local).join(", ")}
              description={follows ? undefined : t("Use the list above")}
              restoreKey={`languages:${id}`}
              onSelect={() => !follows && update(followAgain(settings, id))}
            />
          ))}
        </BpsSettingsGroup>
      </BpHomePane>
      {adding && (
        <BpLanguageMenu
          title={t("Add language")}
          own={[]}
          without={mine}
          onClose={() => setAdding(false)}
          onPick={(name) => {
            setAdding(false);
            if (!name) return;
            change([...mine, name]);
            setLand({ key: name, at: Date.now() });
          }}
        />
      )}
      {asked && (
        <BpsDialog
          title={local(asked)}
          onClose={() => setAsked(null)}
          actions={<BpsButton onSelect={() => setAsked(null)}>{t("Cancel")}</BpsButton>}
        >
          <BpsMenuItem
            label={t("Remove {language}", { language: local(asked) })}
            onSelect={() => {
              const next = mine.filter((name) => name !== asked);
              change(next);
              setAsked(null);
              if (next[0]) setLand({ key: next[0], at: Date.now() });
            }}
          />
        </BpsDialog>
      )}
    </>
  );
}
