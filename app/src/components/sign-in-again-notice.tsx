import { X } from "lucide-react";
import { useState } from "react";
import { rememberSignInsToRepeat, signInsToRepeat } from "@/lib/backup-sign-ins";
import { useT } from "@/lib/i18n";

/** After a restore from a file without keys: which sign-ins to do again. */
export function SignInAgainNotice() {
  const t = useT();
  const [names, setNames] = useState(signInsToRepeat);
  if (names.length === 0) return null;
  const close = () => {
    rememberSignInsToRepeat([]);
    setNames([]);
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[250] flex justify-center px-6">
      <div
        role="status"
        className="pointer-events-auto flex max-w-[34rem] items-start gap-3 rounded-2xl border border-edge bg-surface/98 py-3 ps-4 pe-2 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.75)] animate-popover-in"
      >
        <div className="flex min-w-0 flex-col gap-0.5 py-1">
          <span className="text-[14.5px] font-semibold text-ink">
            {t("Your backup is restored. Sign in or enter the key again for these:")}
          </span>
          <span className="text-[14px] leading-[20px] text-ink-muted">{names.join(", ")}</span>
        </div>
        <button
          type="button"
          onClick={close}
          aria-label={t("common.close")}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
        >
          <X size={16} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}
