import { useState } from "react";
import type { SourceKind } from "@/lib/anime-source";
import { useUiLanguage } from "@/lib/i18n";
import { describe } from "@/lib/my-languages/catalog";
import { useBpT } from "./bp-i18n";
import { BpLanguageMenu } from "./bp-language-menu";
import { BpChip, BpChipDivider } from "./bp-library-chips";
import { BP_KIND_NAME } from "./bp-stream-kind";

const TRACK =
  "flex items-center gap-[clamp(8px,0.75vw,15px)] overflow-x-auto px-[var(--bp-gutter)] py-[26px] -my-[26px] [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

/** Where a title plays from, and in which language: the same two choices as on the computer. */
export function BpKindRow({
  kinds,
  kind,
  counts,
  onKind,
  language,
}: {
  kinds: SourceKind[];
  kind: SourceKind;
  counts: Record<SourceKind, number>;
  onKind: (kind: SourceKind) => void;
  /** Not on an anime page: that one asks for Sub or Dub. */
  language: {
    value: string | null;
    own: string[];
    found: () => ReadonlyMap<string, number>;
    onChange: (language: string | null) => void;
  } | null;
}) {
  const t = useBpT();
  const ui = useUiLanguage();
  const [open, setOpen] = useState(false);
  return (
    <>
      <section
        data-bp-row
        data-bp-kinds
        aria-label={t("Where titles play from")}
        style={{ containIntrinsicSize: "auto 70px" }}
        className="relative shrink-0"
      >
        <div data-bp-scroll-x className={TRACK}>
          {kinds.map((k) => (
            <BpChip
              key={k}
              label={t(BP_KIND_NAME[k])}
              count={counts[k]}
              selected={k === kind}
              restoreKey={`kind:${k}`}
              onSelect={() => onKind(k)}
            />
          ))}
          {language && kinds.length > 0 && <BpChipDivider />}
          {language && (
            <BpChip
              label={`${t("Language")} · ${
                language.value ? describe(language.value, ui).local : t("Any language")
              }`}
              selected={!!language.value}
              restoreKey="kind:language"
              onSelect={() => setOpen(true)}
            />
          )}
        </div>
      </section>
      {open && language && (
        <BpLanguageMenu
          title={t("Language")}
          value={language.value}
          own={language.own}
          found={language.found()}
          any
          onPick={(l) => {
            setOpen(false);
            language.onChange(l);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
