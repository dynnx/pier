import type { ReactNode } from "react";
import { UnderlineTabs } from "@/components/studio";
import { useT } from "@/lib/i18n";
import "./browse.css";

/** The page's name and what can be done, over the line of tabs. The same on every tab. */
export function AddonsHead<T extends string>({
  tabs,
  value,
  onChange,
  attention,
  actions,
}: {
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (tab: T) => void;
  /** The tab with something that needs a look. */
  attention: T | null;
  actions: ReactNode;
}) {
  const t = useT();
  return (
    <header className="ab-head studio-page-enter" data-studio-page-header="">
      <div className="ab-head-line">
        <h1>{t("Add-ons")}</h1>
        {actions}
      </div>
      <UnderlineTabs<T>
        className="ab-tabs"
        label={t("Add-ons")}
        tabs={tabs.map((tab) => ({
          id: tab.id,
          label:
            tab.id === attention && tab.id !== value ? (
              <>
                {tab.label}
                <i className="ab-dot" title={t("Needs attention")} />
                <span className="sr-only">{t("Needs attention")}</span>
              </>
            ) : (
              tab.label
            ),
        }))}
        value={value}
        onChange={onChange}
      />
    </header>
  );
}
