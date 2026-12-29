import { useEffect, useState } from "react";
import { restoreLines, type RestorePart } from "@/lib/restore-missing";
import type { useRestoredPins } from "@/lib/use-restored-pins";
import { pushBpBack } from "../bp-back";
import { BpConfirm } from "../bp-confirm";
import { useBpT } from "../bp-i18n";
import { BpWhoPin } from "../bp-who-is-watching-pin";
import { BP_WHO_CSS } from "../bp-who-is-watching-style";

/** After a restore: what could not be put back, and a new PIN for who had one. Then Pier starts again. */
export function BpBackupRestored({
  missing,
  pins,
}: {
  missing: RestorePart[];
  pins: ReturnType<typeof useRestoredPins>;
}) {
  const t = useBpT();
  const [setting, setSetting] = useState(false);
  const { who, leave, later } = pins;
  const typing = !!who && setting;
  useEffect(() => {
    if (!typing) return;
    return pushBpBack(() => {
      setSetting(false);
      return true;
    });
  }, [typing]);
  if (typing)
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Set a PIN for {name}", { name: who.name })}
        data-bp-dialog
        className="absolute inset-0 z-[80] flex flex-col items-center justify-center bg-[var(--bp-void)] px-[var(--bp-gutter)]"
      >
        <style>{BP_WHO_CSS}</style>
        <BpWhoPin
          key={who.id}
          profile={who}
          parentPassed={pins.proven}
          restored={pins.restored}
          onCancel={() => setSetting(false)}
          onSuccess={() => {
            setSetting(false);
            pins.done();
          }}
        />
      </div>
    );
  const why =
    who &&
    t("Backups don't include PINs. Set a new one so nobody else can open {name}'s profile.", {
      name: who.name,
    });
  return (
    <BpConfirm
      key={who?.id ?? "over"}
      title={t("Backup restored")}
      body={[...restoreLines(missing, t), why].filter(Boolean).join("\n")}
      cancelLabel={who ? t("Later") : t("Reload")}
      confirmLabel={who ? t("Set {name}'s PIN now", { name: who.name }) : undefined}
      onCancel={who ? later : leave}
      onConfirm={() => setSetting(true)}
    />
  );
}
