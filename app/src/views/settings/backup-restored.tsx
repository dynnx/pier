import { useState } from "react";
import { PasswordPrompt } from "@/components/profile-picker/password-prompt";
import { useT } from "@/lib/i18n";
import { restoreLines, type RestorePart } from "@/lib/restore-missing";
import type { useRestoredPins } from "@/lib/use-restored-pins";
import { ROW_DESC, SettingsModal } from "./kit";
import { SButton } from "./ui";

/** After a restore: what could not be put back, and a new PIN for who had one. Then Pier starts again. */
export function BackupRestored({
  missing,
  pins,
}: {
  missing: RestorePart[];
  pins: ReturnType<typeof useRestoredPins>;
}) {
  const t = useT();
  const [setting, setSetting] = useState(false);
  const { who, leave, later } = pins;
  if (who && setting)
    return (
      <SettingsModal key="pin" open onClose={() => setSetting(false)} title={t("Backup restored")}>
        <div className="flex justify-center pb-2">
          <PasswordPrompt
            key={who.id}
            profile={who}
            parent={pins.proven}
            restored={pins.restored}
            onSuccess={() => {
              setSetting(false);
              pins.done();
            }}
            onCancel={() => setSetting(false)}
          />
        </div>
      </SettingsModal>
    );
  return (
    <SettingsModal
      key={who?.id ?? "over"}
      open
      onClose={who ? later : leave}
      title={t("Backup restored")}
      actions={
        who ? (
          <>
            <SButton onClick={later}>{t("Later")}</SButton>
            <SButton variant="primary" onClick={() => setSetting(true)}>
              {t("Set {name}'s PIN now", { name: who.name })}
            </SButton>
          </>
        ) : (
          <SButton variant="primary" onClick={leave}>
            {t("Reload")}
          </SButton>
        )
      }
    >
      {restoreLines(missing, t).map((line) => (
        <p key={line} role="status" className={`max-w-[66ch] ${ROW_DESC}`}>
          {line}
        </p>
      ))}
      {who && (
        <p className={`max-w-[66ch] ${ROW_DESC}`}>
          {t(
            "Backups don't include PINs. Set a new one so nobody else can open {name}'s profile.",
            { name: who.name },
          )}
        </p>
      )}
    </SettingsModal>
  );
}
