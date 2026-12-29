import { useT } from "@/lib/i18n";

export function NoAudioWarning(props: { onUseMpv?: () => void; onDismiss: () => void }) {
  const t = useT();
  return (
    <div className="pointer-events-auto absolute inset-x-0 bottom-32 z-30 mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border border-white/15 bg-black/75 px-6 py-5 text-center text-white backdrop-blur-xl">
      <p className="text-[14px] leading-snug">
        {t("No sound: this player can't play this video's audio format.")}
      </p>
      <div className="flex items-center gap-2">
        {props.onUseMpv && (
          <button
            onClick={props.onUseMpv}
            className="rounded-full bg-ink px-4 py-1.5 text-[13px] font-semibold text-canvas transition-colors hover:bg-ink/90"
          >
            {t("Switch player")}
          </button>
        )}
        <button
          onClick={props.onDismiss}
          className="rounded-full border border-white/20 px-4 py-1.5 text-[13px] font-medium text-white/85 transition-colors hover:bg-white/10"
        >
          {t("Dismiss")}
        </button>
      </div>
    </div>
  );
}

export function HeaderWarning(props: { onPickAnother: () => void }) {
  const t = useT();
  return (
    <div className="pointer-events-auto absolute inset-x-0 bottom-32 z-30 mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border border-white/15 bg-black/75 px-6 py-5 text-center text-white backdrop-blur-xl">
      <p className="text-[14px] leading-snug">
        {t(
          "This file is flagged as not web-playable. Try the mpv backend in Settings or pick another stream.",
        )}
      </p>
      <button
        onClick={props.onPickAnother}
        className="rounded-full bg-ink px-4 py-1.5 text-[13px] font-semibold text-canvas transition-colors hover:bg-ink/90"
      >
        {t("Pick another")}
      </button>
    </div>
  );
}
