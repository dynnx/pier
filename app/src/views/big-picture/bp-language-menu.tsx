import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useUiLanguage } from "@/lib/i18n";
import {
  allLanguages,
  describe,
  findLanguages,
  sameLanguage,
  type Language,
} from "@/lib/my-languages/catalog";
import { useBpT } from "./bp-i18n";
import { useBpTyping } from "./home-edit/use-bp-typing";
import { BpsButton, BpsDialog, BpsMenuItem } from "./studio";

const NONE: ReadonlyMap<string, number> = new Map();
const SEARCH = "language:search";

/** What somebody calls a language, with its own name beside it where that is another one. */
export function BpLanguageName({ language }: { language: Language }) {
  return (
    <>
      <bdi>{language.local}</bdi>
      {language.own.toLocaleLowerCase() !== language.local.toLocaleLowerCase() && (
        <bdi lang={language.code} className="ms-[0.6em] opacity-60">
          {language.own}
        </bdi>
      )}
    </>
  );
}

/** Languages to pick one from: one's own, then what was found, and any other by its name. */
export function BpLanguageMenu({
  title,
  value = null,
  own,
  found = NONE,
  any = false,
  without = [],
  onPick,
  onClose,
}: {
  title: string;
  value?: string | null;
  own: string[];
  found?: ReadonlyMap<string, number>;
  /** For one title: offers "Any language" and how often each is there. Otherwise all are listed. */
  any?: boolean;
  without?: string[];
  onPick: (language: string | null) => void;
  onClose: () => void;
}) {
  const t = useBpT();
  const ui = useUiLanguage();
  const [typed, setTyped] = useState("");
  const { ask, field } = useBpTyping();
  const { mine, there, others } = useMemo(() => {
    const first = own.map((l) => describe(l, ui));
    const seen = [...found.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([l]) => describe(l, ui))
      .filter((l) => !first.some((m) => m.code === l.code));
    const known = new Set([...first, ...seen].map((l) => l.code));
    return {
      mine: first,
      there: seen,
      others: allLanguages(ui).filter(
        (l) => !known.has(l.code) && !without.some((w) => sameLanguage(w, l.name)),
      ),
    };
  }, [own, found, without, ui]);
  const looked = typed.trim() ? findLanguages([...mine, ...there, ...others], typed) : null;
  const count = (l: Language) => {
    let n = 0;
    for (const [name, times] of found) if (sameLanguage(name, l.name)) n += times;
    return n;
  };
  const chosen = value && ![...mine, ...there].some((l) => sameLanguage(l.name, value));
  const listed = looked ?? [
    ...mine,
    ...there,
    ...(any ? (chosen ? [describe(value, ui)] : []) : others),
  ];
  return (
    <>
      <BpsDialog
        title={title}
        onClose={onClose}
        width="640px"
        actions={<BpsButton onSelect={onClose}>{t("Close")}</BpsButton>}
      >
        <BpsMenuItem
          icon={<Search size={20} strokeWidth={2} aria-hidden />}
          label={typed.trim() ? `${t("Search languages")}: ${typed}` : t("Search languages")}
          restoreKey={SEARCH}
          autofocus={!any}
          onSelect={() =>
            ask({ label: t("Search languages"), start: typed, back: SEARCH, done: setTyped })
          }
        />
        {any && !looked && (
          <BpsMenuItem
            label={t("Any language")}
            picked={!value}
            autofocus={!value}
            onSelect={() => onPick(null)}
          />
        )}
        {listed.map((l) => {
          const on = !!value && sameLanguage(value, l.name);
          return (
            <BpsMenuItem
              key={l.code}
              label={<BpLanguageName language={l} />}
              hint={any ? count(l) || t("Not found here") : undefined}
              picked={any && on}
              autofocus={any && on}
              onSelect={() => onPick(l.name)}
            />
          );
        })}
        {looked?.length === 0 && (
          <p
            role="status"
            className="px-[clamp(12px,1.2vw,24px)] py-[clamp(12px,1.8vh,22px)] text-[clamp(14.5px,2.05vh,22px)] text-ink-muted"
          >
            {t("No language by that name.")}
          </p>
        )}
      </BpsDialog>
      {field}
    </>
  );
}
