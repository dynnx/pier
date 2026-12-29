import { useT } from "@/lib/i18n";
import type { SourceFix } from "@/lib/source-reason";
import { useView } from "@/lib/view";

const NAME: Record<SourceFix, string> = {
  torrents: "Open settings",
  never: "Open settings",
  debrid: "Open settings",
  providers: "Add a provider",
  folders: "Folders",
};

/** The way to what puts it right, the same from a page and from Settings. */
export function useSourceFix() {
  const { openSettings, setView } = useView();
  return (fix: SourceFix) => {
    if (fix === "providers") setView("addons");
    else if (fix === "folders") openSettings("library", "library");
    else if (fix === "debrid") openSettings("streaming", "services", "Debrid services");
    else if (fix === "never") openSettings("p2p", "engine", "Power tools & diagnostics");
    else openSettings("p2p", "engine", "P2P streaming");
  };
}

export function FixButton({ fix, className = "" }: { fix: SourceFix; className?: string }) {
  const t = useT();
  const run = useSourceFix();
  return (
    <button
      type="button"
      data-fix={fix}
      onClick={() => run(fix)}
      className={`rounded-sm font-medium text-ink underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink ${className}`}
    >
      {t(NAME[fix])}
    </button>
  );
}
