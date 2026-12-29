import { Button } from "@/components/studio";
import { useT } from "@/lib/i18n";
import { useNight } from "@/lib/swipe/night-store";
import { openSwipe } from "@/lib/swipe/swipe-store";
import { useTogether } from "@/lib/together/provider";
import { useView } from "@/lib/view";

/** In the room's panel: starts a movie night, or goes into the one that is on. */
export function NightEntry() {
  const t = useT();
  const { night, view } = useNight();
  const { closeModal } = useTogether();
  const { player } = useView();
  // It would open over the title they are watching.
  if (!night || !view.online || player) return null;
  return (
    <section className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-ink-muted">{t("Movie night")}</p>
        <p className="text-[15px] leading-6 text-ink">{t("Swipe to choose")}</p>
      </div>
      <Button
        size="sm"
        className="w-[92px] text-[13px]"
        onClick={() => {
          closeModal();
          if (view.game && !view.playing) night.join();
          openSwipe();
        }}
      >
        {view.game ? t("Join") : t("Start")}
      </Button>
    </section>
  );
}
