import { useT } from "@/lib/i18n";
import { ExperimentalChangelog } from "@/components/update/experimental-changelog";
import { useInAppUpdatesSupported } from "@/lib/updater/in-app-updates";
import { SettingRow } from "./kit";
import { Section } from "./shared";
import { ModifyInstallationRow, UpdatesRow } from "./advanced-panel";
import { RollbackRow } from "./rollback-row";
import { BuildFeedback } from "./build-feedback";
import { BackupRow } from "./backup-row";
import { MangaImportRow } from "./manga-import-row";
import { SettingsRecoverRow } from "./settings-recover-row";
import { readBetaReturnContext } from "@/lib/updater/beta-return";
import { APP_NAME, IS_PIER_BETA } from "@/lib/pier-beta";
import { IS_HARBOR_PLUS, PLUS_VERSION } from "@/lib/updater/plus-build";
import { WhatsNewSection } from "@/lib/whats-new/beta-only";
import { PlusChannelRow } from "./plus-channel-row";

export function UpdatesPanel() {
  const t = useT();
  const supportsInAppUpdates = useInAppUpdatesSupported();
  const experimentalInstalled = readBetaReturnContext(__APP_VERSION__) !== null;

  return (
    <>
      {!IS_HARBOR_PLUS && <ExperimentalChangelog />}
      {supportsInAppUpdates && (
        <Section
          title={t("Updates")}
          subtitle={t(
            "Pier checks its GitHub releases for new versions and installs them in place. Nothing installs until you choose to, and a dismissed update never nags you again.",
          )}
        >
          <UpdatesRow />
          {IS_HARBOR_PLUS && <PlusChannelRow />}
          <ModifyInstallationRow />
          {/* Harbor Plus rollback is not built yet; this list reads upstream-style releases. */}
          {!experimentalInstalled && !IS_HARBOR_PLUS && <RollbackRow />}
          <BuildFeedback />
        </Section>
      )}
      {IS_PIER_BETA && (
        <Section title={t("Updates")}>
          <SettingRow
            label={`${APP_NAME} ${PLUS_VERSION}`}
            desc={t("Pier Beta does not update itself. The Pier beside it stays as it is.")}
          />
        </Section>
      )}

      <WhatsNewSection />

      <Section
        title={t("Backup & restore")}
        subtitle={t(
          "Save your Pier setup to a file, then restore it on a new computer or keep it as a backup. Sign-ins and keys are only in it when you choose them. Your Stremio sign-in never is.",
        )}
      >
        <SettingsRecoverRow />
        <BackupRow />
        <MangaImportRow />
      </Section>
    </>
  );
}
