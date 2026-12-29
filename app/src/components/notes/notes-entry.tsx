import { Button } from "@/components/studio";
import { useT } from "@/lib/i18n";
import { openNotesWindow, useMayHaveNotes } from "@/lib/together/notes-store";
import { useTogether } from "@/lib/together/provider";

/** In the Watch Together panel, in a room or not: the way to notes for a friend who watches later. */
export function NotesEntry() {
  const t = useT();
  const { closeModal } = useTogether();
  if (!useMayHaveNotes()) return null;
  return (
    <section className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-ink-muted">{t("Notes from friends")}</p>
        <p className="text-[15px] leading-6 text-ink">{t("For whoever watches later")}</p>
      </div>
      <Button
        size="sm"
        className="w-[92px] text-[13px]"
        onClick={() => {
          closeModal();
          openNotesWindow();
        }}
      >
        {t("Open")}
      </Button>
    </section>
  );
}
