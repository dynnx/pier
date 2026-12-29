import { useState } from "react";
import { X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useNight } from "@/lib/swipe/night-store";
import { openSwipe } from "@/lib/swipe/swipe-store";
import { useTogether } from "@/lib/together/provider";
import { useView } from "@/lib/view";

/** Says once that someone in the room began a movie night. Never over a playing title. */
export function NightCall() {
  const t = useT();
  const { night, view } = useNight();
  const { snapshot, incomingInvite } = useTogether();
  const { player, picker } = useView();
  const [no, setNo] = useState<string | null>(null);
  const { game } = view;
  if (!game || view.playing || no === game.id || player || picker || incomingInvite) return null;
  const name = snapshot.participants.find((one) => one.id === game.by)?.name;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-6 z-[225] flex justify-center px-6">
      <div
        role="status"
        className="pointer-events-auto flex max-w-full animate-popover-in items-center gap-3 rounded-full border border-edge bg-surface py-2 pe-2 ps-5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.75)]"
      >
        <span className="min-w-0 truncate text-[14.5px] text-ink">
          {name ? t("{name} started a movie night", { name }) : t("Movie night")}
        </span>
        <button
          type="button"
          onClick={() => {
            night?.join();
            openSwipe();
          }}
          className="inline-flex h-9 shrink-0 items-center rounded-full bg-ink px-4 text-[13.5px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60"
        >
          {t("Join")}
        </button>
        <button
          type="button"
          aria-label={t("Dismiss")}
          onClick={() => setNo(game.id)}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60"
        >
          <X size={16} strokeWidth={1.9} aria-hidden />
        </button>
      </div>
    </div>
  );
}
