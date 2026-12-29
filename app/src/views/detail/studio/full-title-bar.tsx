import { useNewAnimePage } from "@/lib/anime-source";
import { useEffect, type ReactNode } from "react";
import { ChevronLeft, Minimize2, PanelLeft } from "lucide-react";
import { BookmarksButton } from "@/components/bookmarks-popover";
import { DownloadsButton } from "@/components/downloads-popover";
import { RecordingPill } from "@/chrome/recording-pill";
import { SleepTimerButton } from "@/chrome/sleep-timer-button";
import { useStudioTop } from "@/chrome/studio/rail-open";
import { setTitleMenu, useTitleMenu, useTitleMenuRest } from "@/chrome/studio/title-menu";
import { StudioWindowButtons } from "@/chrome/studio/window-buttons";
import { useT } from "@/lib/i18n";
import { useSectionBack } from "@/lib/section-back";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";

/**
 * The top of a full screen title: the menu button and Back at the start, Pop-out at the end. They
 * stay while the page scrolls, on dark pills so they read over a bright picture.
 */
export function FullTitleBar({
  active,
  solid,
  besidePanel,
  onPopOut,
}: {
  active: boolean;
  /** The page has scrolled, so its text passes under the buttons. */
  solid: boolean;
  /** The Assistant's side panel is open; it holds the window buttons meanwhile. */
  besidePanel?: boolean;
  /** Absent where there is no room or no page to float over. */
  onPopOut?: () => void;
}) {
  const t = useT();
  const { goBack, canGoBack, setView } = useView();
  const { settings } = useSettings();
  const newPage = useNewAnimePage();
  const out = useTitleMenu() === "over";
  const top = useStudioTop();
  // A menu at the top brings its own Back and window buttons, right above these.
  const doubled = out && !!top;
  const rest = useTitleMenuRest();
  const hide = () => setTitleMenu(rest);
  // Back and Esc put the menu away first.
  useSectionBack(hide, active && out, true);
  useEffect(() => {
    if (!active || !out) return;
    const away = (e: PointerEvent) => {
      const at = e.target as Element | null;
      if (at?.closest?.(".studio-title-page main")) hide();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [active, out, rest]);

  const label = out ? t("Collapse sidebar") : t("Expand sidebar");
  return (
    <div
      data-tauri-drag-region
      data-menu={out ? (top ? "top" : "side") : undefined}
      data-full-title-bar=""
      data-solid={solid ? "" : undefined}
      data-beside-panel={besidePanel ? "" : undefined}
      className="studio-full-bar"
    >
      <Pill
        label={label}
        expanded={out}
        square
        onClick={() => setTitleMenu(out ? rest : "over")}
        data-full-menu=""
      >
        <PanelLeft size={17} strokeWidth={2} className="dir-icon" aria-hidden />
      </Pill>
      {!(doubled && canGoBack) && (
        <Pill onClick={() => (canGoBack ? goBack() : setView("home"))} data-full-back="">
          <ChevronLeft size={17} strokeWidth={2} className="dir-icon" aria-hidden />
          {t("common.back")}
        </Pill>
      )}
      <span data-tauri-drag-region className="h-full flex-1" />
      <RecordingPill />
      {out && !top && (
        <span className="hidden items-center gap-1.5 min-[900px]:flex">
          {settings.navbarSleepTimer && <SleepTimerButton />}
          <DownloadsButton />
          <BookmarksButton />
        </span>
      )}
      {onPopOut && (
        <Pill onClick={onPopOut} data-title-open-as="popout">
          <Minimize2 size={17} strokeWidth={2} aria-hidden />
          {t(newPage ? "Shrink" : "Pop-out")}
        </Pill>
      )}
      {!doubled && !besidePanel && <StudioWindowButtons />}
    </div>
  );
}

function Pill({
  label,
  expanded,
  square,
  onClick,
  children,
  ...data
}: {
  label?: string;
  expanded?: boolean;
  square?: boolean;
  onClick: () => void;
  children: ReactNode;
} & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      {...data}
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      onClick={onClick}
      className={`studio-full-pill ${square ? "w-9 !px-0" : ""}`}
    >
      {children}
    </button>
  );
}
