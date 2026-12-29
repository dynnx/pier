import { ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "@/components/studio";
import { startTyping } from "@/lib/keyboard-navigation";
import { getUiLanguage, useT, useUiLanguage } from "@/lib/i18n";
import {
  allLanguages,
  describe,
  findLanguages,
  sameLanguage,
  type Language,
} from "@/lib/my-languages/catalog";

const NONE: ReadonlyMap<string, number> = new Map();

/** What somebody calls a language, with its own name beside it where that is another one. */
export function LanguageName({ language }: { language: Language }) {
  return (
    <>
      <bdi>{language.local}</bdi>
      {language.own.toLocaleLowerCase() !== language.local.toLocaleLowerCase() && (
        <bdi lang={language.code} className="ms-2 text-ink-subtle">
          {language.own}
        </bdi>
      )}
    </>
  );
}

/** The languages of a page: one's own first, then what was really found, then any by its name. */
export function LanguagePicker({
  value,
  own,
  found,
  onChange,
}: {
  /** The one chosen for this title; null is any. */
  value: string | null;
  own: string[];
  /** How many sources there are of each. */
  found: ReadonlyMap<string, number>;
  onChange: (language: string | null) => void;
}) {
  const t = useT();
  const ui = useUiLanguage();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const choose = (language: string | null) => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
    if (language !== value) onChange(language);
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        data-language-picker
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex max-w-72 items-center gap-1.5 rounded-sm py-1.5 text-[14px] font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
      >
        <span className="text-ink-subtle">{t("Language")}</span>
        <span className="truncate text-ink">
          {value ? describe(value, ui).local : t("Any language")}
        </span>
        <ChevronDown size={15} strokeWidth={2.2} className="shrink-0 text-ink-subtle" aria-hidden />
      </button>
      <LanguageMenu
        anchorRef={button}
        open={open}
        onClose={() => setOpen(false)}
        value={value}
        first={own}
        found={found}
        any
        onPick={choose}
      />
    </>
  );
}

/** The search itself, for the page of a title and for the setting. */
export function LanguageMenu({
  anchorRef,
  open,
  onClose,
  value = null,
  first,
  found = NONE,
  any = false,
  without = [],
  onPick,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  value?: string | null;
  /** Stand on top, whether they were found or not. */
  first: string[];
  found?: ReadonlyMap<string, number>;
  /** Offers "Any language", and says of each how often it is there. */
  any?: boolean;
  /** Chosen already, so not offered. */
  without?: string[];
  onPick: (language: string | null) => void;
}) {
  return (
    <Popover anchorRef={anchorRef} open={open} onClose={onClose} width={310}>
      <Inside {...{ value, first, found, any, without, onPick }} />
    </Popover>
  );
}

function Inside({
  value,
  first,
  found,
  any,
  without,
  onPick,
}: {
  value: string | null;
  first: string[];
  found: ReadonlyMap<string, number>;
  any: boolean;
  without: string[];
  onPick: (language: string | null) => void;
}) {
  const t = useT();
  const ui = getUiLanguage();
  const [typed, setTyped] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The menu is placed, then shown; until then the field cannot take the focus.
    let tries = 30;
    let frame = requestAnimationFrame(function enter() {
      field.current?.focus({ preventScroll: true });
      if (document.activeElement === field.current) startTyping(field.current);
      else if (--tries > 0) frame = requestAnimationFrame(enter);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const every = useMemo(
    () => allLanguages(ui).filter((l) => !without.some((w) => sameLanguage(w, l.name))),
    [ui, without],
  );
  const mine = useMemo(() => first.map((l) => describe(l, ui)), [first, ui]);
  const there = useMemo(
    () =>
      [...found.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([l]) => describe(l, ui))
        .filter((l) => !mine.some((m) => m.code === l.code)),
    [found, mine, ui],
  );
  const others = useMemo(
    () => every.filter((l) => ![...mine, ...there].some((x) => x.code === l.code)),
    [every, mine, there],
  );
  const looked = typed.trim()
    ? // Among equals the ones that are there come first.
      findLanguages([...mine, ...there, ...others], typed)
    : null;
  const count = (l: Language) => {
    let n = 0;
    for (const [name, times] of found) if (sameLanguage(name, l.name)) n += times;
    return n;
  };
  const row = (l: Language) => (
    <MenuItem
      key={l.code}
      label={<LanguageName language={l} />}
      checked={any ? !!value && sameLanguage(value, l.name) : undefined}
      hint={
        any ? <span className="tabular-nums">{count(l) || t("Not found here")}</span> : undefined
      }
      onSelect={() => onPick(l.name)}
    />
  );
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && looked?.[0]) {
      e.preventDefault();
      onPick(looked[0].name);
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      list.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
    }
  };
  return (
    <div data-language-search className="flex min-h-0 flex-col">
      <label
        data-tv-text-field=""
        className="flex h-11 shrink-0 items-center gap-2.5 border-b border-edge-soft px-2.5"
      >
        <Search size={16} strokeWidth={2} className="shrink-0 text-ink-subtle" aria-hidden />
        <input
          ref={field}
          type="text"
          dir="auto"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={onKey}
          aria-label={t("Search languages")}
          placeholder={t("Search languages")}
          spellCheck={false}
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-subtle"
        />
      </label>
      <div ref={list} className="mt-1 max-h-[min(56vh,25rem)] overflow-y-auto">
        {looked ? (
          looked.length > 0 ? (
            looked.map(row)
          ) : (
            <p role="status" className="px-2.5 py-4 text-[13px] text-ink-subtle">
              {t("No language by that name.")}
            </p>
          )
        ) : (
          <>
            {any && (
              <MenuItem label={t("Any language")} checked={!value} onSelect={() => onPick(null)} />
            )}
            {mine.length > 0 && any && <MenuLabel>{t("Languages I understand")}</MenuLabel>}
            {mine.map(row)}
            {there.length > 0 && <MenuLabel>{t("Also found here")}</MenuLabel>}
            {there.map(row)}
            {!any && others.map(row)}
            {any && value && ![...mine, ...there].some((l) => sameLanguage(l.name, value)) && (
              <>
                <MenuSeparator />
                {row(describe(value, ui))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
