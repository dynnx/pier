import { useT } from "@/lib/i18n";

/** Shown over the reader when this person read on somewhere else. Nothing moves until they say so. */
export function PlaceElsewhere({
  part,
  onGo,
  onStay,
}: {
  part: number;
  onGo: () => void;
  onStay: () => void;
}) {
  const t = useT();
  return (
    <div
      role="status"
      className="studio-anim-fade-up fixed bottom-20 left-1/2 z-[95] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-1 rounded-xl border border-white/10 bg-[#1b1c1f] py-1.5 pe-1.5 ps-4 text-[13.5px] text-white shadow-2xl"
    >
      <span className="me-2">
        {t("You read to {percent}% on another device.", { percent: Math.round(part * 100) })}
      </span>
      <button
        type="button"
        onClick={onGo}
        className="h-8 shrink-0 rounded-lg bg-white px-3 font-medium text-[#0f0f0f]"
      >
        {t("Go there")}
      </button>
      <button
        type="button"
        onClick={onStay}
        className="h-8 shrink-0 rounded-lg px-3 text-white/75 hover:bg-white/10 hover:text-white"
      >
        {t("Stay here")}
      </button>
    </div>
  );
}
