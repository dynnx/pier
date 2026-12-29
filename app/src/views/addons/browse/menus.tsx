import { useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useEscape } from "@/components/modal-shell";
import { MenuItem, MenuLabel, Popover } from "@/components/studio";
import {
  ALL_LANGUAGES,
  BROWSE_ORDER,
  filterChoices,
  NO_FILTER,
  toggleFilter,
  type BrowseFilter,
  type BrowseItem,
  type FilterGroup,
} from "@/lib/addons-store/browse";
import type { AddonCover, AddonFamily } from "@/lib/addons-store/link-kind";
import { useT, useUiLanguage } from "@/lib/i18n";
import { languageNames } from "@/views/settings/plugins-panel/bits";
import type { InstalledStatus } from "../studio/installed";
import { coverLabel, familyLabel } from "../studio/words";

export type Sort = "suggested" | "name" | "language";
const SORTS: { id: Sort; label: string }[] = [
  { id: "suggested", label: "Suggested" },
  { id: "name", label: "Name" },
  { id: "language", label: "Language" },
];

export function SortMenu({ value, onChange }: { value: Sort; onChange: (sort: Sort) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  useEscape(() => setOpen(false), open);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="ab-quiet"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
      >
        {t("Sort")}
        {value !== "suggested" && <b>{t(SORTS.find((one) => one.id === value)!.label)}</b>}
        <ChevronDown aria-hidden />
      </button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} width={190}>
        {SORTS.map((one) => (
          <MenuItem
            key={one.id}
            label={t(one.label)}
            checked={value === one.id}
            onSelect={() => {
              setOpen(false);
              onChange(one.id);
            }}
          />
        ))}
      </Popover>
    </>
  );
}

const STATUS: { id: InstalledStatus; label: string }[] = [
  { id: "all", label: "All" },
  { id: "on", label: "Turned on" },
  { id: "off", label: "Turned off" },
  { id: "updates", label: "Updates" },
];

/** Which of the installed ones to show: by how they stand, and by language. */
export function ShowMenu({
  status,
  onStatus,
  language,
  languages,
  onLanguage,
}: {
  status: InstalledStatus;
  onStatus: (status: InstalledStatus) => void;
  language: string;
  languages: { value: string; label: string }[];
  onLanguage: (language: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  useEscape(() => setOpen(false), open);
  const picked = [
    status !== "all" && t(STATUS.find((one) => one.id === status)!.label),
    languages.find((one) => one.value === language)?.label,
  ].filter(Boolean);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="ab-quiet"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
      >
        {t("Show")}
        {picked.length > 0 && <b>{picked.join(", ")}</b>}
        <ChevronDown aria-hidden />
      </button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} width={220}>
        <div className="ab-filter-list">
          {STATUS.map((one) => (
            <MenuItem
              key={one.id}
              label={t(one.label)}
              checked={status === one.id}
              onSelect={() => onStatus(one.id)}
            />
          ))}
          {languages.length > 0 && (
            <>
              <MenuLabel>{t("Language")}</MenuLabel>
              {[{ value: "", label: t("Any language") }, ...languages].map((one) => (
                <MenuItem
                  key={one.value}
                  label={one.label}
                  checked={language === one.value}
                  onSelect={() => onLanguage(one.value)}
                />
              ))}
            </>
          )}
        </div>
      </Popover>
    </>
  );
}

const GROUPS: { id: FilterGroup; label: string }[] = [
  { id: "covers", label: "Kind" },
  { id: "langs", label: "Language" },
  { id: "families", label: "Format" },
];

export const filterCount = (filter: BrowseFilter): number =>
  filter.covers.length + filter.langs.length + filter.families.length;

export function FilterMenu({
  items,
  value,
  onChange,
}: {
  items: BrowseItem[];
  value: BrowseFilter;
  onChange: (filter: BrowseFilter) => void;
}) {
  const t = useT();
  const ui = useUiLanguage();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  useEscape(() => setOpen(false), open);
  const nameOf = useMemo(
    () => (group: FilterGroup, one: string) =>
      group === "covers"
        ? coverLabel(t, one as AddonCover)
        : group === "families"
          ? familyLabel(one as AddonFamily)
          : one === ALL_LANGUAGES
            ? t("All languages")
            : languageNames([one], ui, t("All languages")),
    [t, ui],
  );
  const groups = open
    ? GROUPS.map(({ id, label }) => ({
        id,
        label,
        choices: filterChoices(items, value, id)
          .map((choice) => ({ ...choice, name: nameOf(id, choice.value) }))
          .sort((a, b) =>
            id === "covers"
              ? BROWSE_ORDER.indexOf(a.value as AddonCover) -
                BROWSE_ORDER.indexOf(b.value as AddonCover)
              : a.value === ALL_LANGUAGES
                ? -1
                : b.value === ALL_LANGUAGES
                  ? 1
                  : a.name.localeCompare(b.name, ui),
          ),
      }))
    : [];
  const picked = GROUPS.flatMap(({ id }) => value[id].map((one) => nameOf(id, one)));
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="ab-quiet"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
      >
        {t("Filter")}
        {picked.length > 0 && (
          <b>
            {picked.slice(0, 2).join(", ")}
            {picked.length > 2 && ` +${picked.length - 2}`}
          </b>
        )}
        <ChevronDown aria-hidden />
      </button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} fitContent>
        <div className="ab-filter">
          {groups.map((group) => (
            <div key={group.id} role="group" aria-label={t(group.label)}>
              <h3>{t(group.label)}</h3>
              <div className="ab-filter-list">
                {group.choices.map((choice) => (
                  <MenuItem
                    key={choice.value}
                    label={choice.name}
                    checked={value[group.id].includes(choice.value)}
                    disabled={choice.empty}
                    onSelect={() => onChange(toggleFilter(value, group.id, choice.value))}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        {picked.length > 0 && (
          <div className="ab-filter-foot">
            <button
              type="button"
              role="menuitem"
              className="ab-quiet"
              onClick={() => {
                onChange(NO_FILTER);
                setOpen(false);
              }}
            >
              {t("Clear the filter")}
            </button>
          </div>
        )}
      </Popover>
    </>
  );
}
