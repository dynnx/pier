import { ActionRow } from "./action-row";
import { ExperimentalChangelog } from "@/components/update/experimental-changelog";
import { useOnboarding } from "@/lib/onboarding";
import { Check, RotateCw } from "../icons";
import { useEffect, useState } from "react";
import { IS_BETA_BUILD } from "@/lib/build-info";
import { PLUS_VERSION } from "@/lib/updater/plus-build";
import { useT } from "@/lib/i18n";
import { readBetaReturnContext } from "@/lib/updater/beta-return";
import { ROW_DESC, Section } from "../shared";
import { SettingRow } from "../kit";
import { Signature } from "../signature";
import { isTauri } from "../player-panel/internals";
import { JoinDiscordCard } from "@/views/account/join-discord-card";
import { SupportPierCard } from "@/views/account/support-pier-card";
import { LegalText } from "@/components/legal-text";

export function AboutTab() {
  const t = useT();
  return (
    <>
      <Section
        title={t("Onboarding")}
        subtitle={t("Replay the walkthrough or unhide every dismissed tip in the app.")}
      >
        <OnboardingRow />
      </Section>

      <Section title={t("About")} subtitle={t("Build identity. Useful when filing a bug report.")}>
        <AboutRow />
        <JoinDiscordCard />
        <SupportPierCard />
        <ExperimentalChangelog />
      </Section>

      <LegalDisclaimer />

      <Signature />
    </>
  );
}

function AboutRow() {
  const t = useT();
  const experimental = readBetaReturnContext(__APP_VERSION__);
  return (
    <>
      <InfoLine
        label={t("Version")}
        value={
          experimental
            ? `${experimental.experimentalVersion} (${t("Experimental")})`
            : PLUS_VERSION || `${__APP_VERSION__}${IS_BETA_BUILD ? ` (${t("Beta")})` : ""}`
        }
      />
      <InfoLine label={t("Build")} value={isTauri ? t("Desktop (Tauri 2 / WebView2)") : t("Web")} />
    </>
  );
}

function InfoLine({ label, value }: { label: string; value: string }) {
  return (
    <SettingRow label={label}>
      <span className={`min-w-0 break-words text-end tabular-nums ${ROW_DESC}`}>{value}</span>
    </SettingRow>
  );
}

function LegalDisclaimer() {
  const t = useT();
  return (
    <Section title={t("Legal")}>
      <LegalText className={`max-w-[70ch] ${ROW_DESC}`} />
    </Section>
  );
}

function OnboardingRow() {
  const tr = useT();
  const { resetOnboarding, resetNudges } = useOnboarding();
  const [phase, setPhase] = useState<"idle" | "walkthrough" | "hints">("idle");
  useEffect(() => {
    if (phase === "idle") return;
    const t = setTimeout(() => setPhase("idle"), 1400);
    return () => clearTimeout(t);
  }, [phase]);

  return (
    <>
      <ActionRow
        label={tr("Replay walkthrough")}
        sub={tr("Re-runs the welcome flow and clears every dismissed tip.")}
        cta={phase === "walkthrough" ? tr("Done") : tr("Replay")}
        icon={
          phase === "walkthrough" ? <Check size={16} strokeWidth={2.6} /> : <RotateCw size={16} />
        }
        tone={phase === "walkthrough" ? "success" : "neutral"}
        onClick={() => {
          resetOnboarding();
          setPhase("walkthrough");
        }}
      />
      <ActionRow
        label={tr("Restore dismissed hints")}
        sub={tr(
          "Brings back the small in-app tips you've dismissed without redoing the welcome flow.",
        )}
        cta={phase === "hints" ? tr("Restored") : tr("Restore")}
        icon={phase === "hints" ? <Check size={16} strokeWidth={2.6} /> : <RotateCw size={16} />}
        tone={phase === "hints" ? "success" : "neutral"}
        onClick={() => {
          resetNudges();
          setPhase("hints");
        }}
      />
    </>
  );
}
