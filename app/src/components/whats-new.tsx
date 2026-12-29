import { Gift } from "lucide-react";
import {
  RailLabel,
  RailTip,
  railItemClass,
  useIconRail,
  useRailOpen,
} from "@/chrome/studio/rail-open";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";
import { useWhatsNew } from "@/lib/whats-new/use-whats-new";

/** Beside the bell in every menu: opens the page with everything the last big update brought. */
export function WhatsNewButton() {
  const { shown, dot } = useWhatsNew();
  const studio = useIsStudio();
  if (!shown) return null;
  return studio ? <RailButton dot={dot} /> : <RoundButton dot={dot} />;
}

function useButton(dot: boolean) {
  const t = useT();
  const { view, setView } = useView();
  const label = t("whatsNew.title");
  const here = view === "whats-new";
  return {
    label,
    props: {
      type: "button" as const,
      "data-whats-new": dot ? "new" : "",
      "data-active": here ? "" : undefined,
      "aria-current": here ? ("page" as const) : undefined,
      "aria-label": dot ? t("whatsNew.unopened") : label,
      onClick: () => setView("whats-new"),
    },
  };
}

function RailButton({ dot }: { dot: boolean }) {
  const open = useRailOpen();
  const iconRail = useIconRail();
  const { label, props } = useButton(dot);
  return (
    <RailTip label={label}>
      <button {...props} className={railItemClass(open)}>
        <Gift
          size={open || iconRail ? 20 : 22}
          strokeWidth={1.8}
          className="shrink-0"
          aria-hidden
        />
        <RailLabel>{label}</RailLabel>
        {dot && (
          <span
            aria-hidden
            className={`pointer-events-none h-2 w-2 shrink-0 rounded-full bg-ink ${
              open ? "me-1" : "absolute end-2.5 top-2 ring-2 ring-canvas"
            }`}
          />
        )}
      </button>
    </RailTip>
  );
}

function RoundButton({ dot }: { dot: boolean }) {
  const { label, props } = useButton(dot);
  return (
    <button
      {...props}
      title={label}
      className="harbor-navbtn relative grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink-muted transition-colors hover:bg-elevated/60 hover:text-ink aria-[current]:text-ink"
    >
      <Gift size={17} strokeWidth={2} aria-hidden />
      {dot && (
        <span
          aria-hidden
          className="pointer-events-none absolute end-1.5 top-1.5 h-2 w-2 rounded-full bg-ink ring-2 ring-canvas"
        />
      )}
    </button>
  );
}
