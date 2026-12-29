import type { ReactNode } from "react";
import { useT } from "@/lib/i18n";

/** All first, and then a tab for each kind there is. */
export function KindTabs<T extends string>({
  kinds,
  value,
  onChange,
  allLine,
}: {
  kinds: { id: T; label: string }[];
  /** Nothing is "All". */
  value: T | null;
  onChange: (kind: T | null) => void;
  /** What stands under "All" while it is open, instead of the plain line. */
  allLine?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="ab-kinds" role="tablist" aria-label={t("Categories")} data-arrow-nav="">
      {[null, ...kinds].map((kind) => {
        const id = kind?.id ?? null;
        const on = id === value;
        return (
          <button
            key={id ?? "all"}
            type="button"
            role="tab"
            data-kind={id ?? "all"}
            aria-selected={on}
            onClick={() => onChange(id)}
          >
            {kind ? kind.label : t("All")}
            {on && ((!kind && allLine) || <i className="ab-kind-line" aria-hidden />)}
          </button>
        );
      })}
    </div>
  );
}
