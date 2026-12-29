import { useState } from "react";
import { LockWindow } from "@/components/arrived-lock";
import { makeCode, sealCode } from "@/lib/cloud/recovery-code";
import { keepCode } from "@/lib/cloud/unlock";
import { useT } from "@/lib/i18n";
import { useProfiles, type Profile } from "@/lib/profiles";

/** Shows a new recovery code, once. It counts from "I wrote it down" on, and never before. */
export function RecoveryCodeWindow({
  profile,
  onDone,
}: {
  profile: Profile;
  /** `kept`: it was written down. Null when it was closed without an answer. */
  onDone: (kept: boolean | null) => void;
}) {
  const t = useT();
  const { profiles } = useProfiles();
  const [code] = useState(makeCode);
  const [busy, setBusy] = useState(false);
  const keep = async () => {
    setBusy(true);
    keepCode(await sealCode(code), profile.id, profiles);
    onDone(true);
  };
  return (
    <LockWindow
      title={t("Recovery code for {name}", { name: profile.name })}
      about={t(
        "Write down this recovery code. It opens the profile if the PIN is lost. It is shown only once.",
      )}
      onCancel={() => onDone(null)}
    >
      <p
        dir="ltr"
        className="select-text text-center text-[21px] font-semibold tabular-nums tracking-[0.06em] text-ink"
      >
        {code}
      </p>
      <p className="text-[12.5px] leading-relaxed text-ink-muted">
        {t("You can also make one later: open Settings, then Profiles, and edit this profile.")}
      </p>
      <div className="flex gap-2.5">
        <button
          type="button"
          data-window-cell="1,0"
          disabled={busy}
          onClick={() => onDone(false)}
          className="h-12 flex-1 rounded-xl bg-canvas/55 text-[15px] font-semibold text-ink-muted transition-colors hover:text-ink disabled:opacity-40"
        >
          {t("Not now")}
        </button>
        <button
          type="button"
          data-window-cell="1,1"
          data-window-start=""
          disabled={busy}
          onClick={() => void keep()}
          className="h-12 flex-1 rounded-xl bg-ink text-[15px] font-semibold text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {t("I wrote it down")}
        </button>
      </div>
    </LockWindow>
  );
}
