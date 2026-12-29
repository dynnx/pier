import { ChevronLeft, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { ArrivedLock } from "@/components/arrived-lock";
import { AvatarImage } from "@/components/avatar-image";
import { useT, useUiLanguage } from "@/lib/i18n";
import { lockOwner } from "@/lib/cloud/arrived";
import { useProfiles, type Profile } from "@/lib/profiles";
import { pinCheck } from "@/lib/pin-tries";
import { pinIsElsewhere, pinIsNeeded } from "@/lib/pin-needed";
import { useNewPin, type RestoredPeople } from "./new-pin";
import { PinEntry } from "./pin-entry";

export function PasswordPrompt({
  profile,
  parent,
  restored,
  onSuccess,
  onCancel,
}: {
  profile: Profile;
  /** The parent PIN of the child who was here was typed for this. */
  parent?: boolean;
  /** For somebody of a backup that was just restored. */
  restored?: RestoredPeople;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [arrived] = useState(() => pinIsElsewhere(profile));
  // Its PIN was taken off on the other device while this was open.
  const opens = arrived && !profile.passwordHash;
  useEffect(() => {
    if (opens) onSuccess();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opens]);
  if (!profile.passwordHash) return null;
  const targetHash = profile.passwordHash;
  return (
    <div className="flex w-full max-w-[420px] flex-col items-center gap-6 animate-in fade-in slide-in-from-bottom-2 duration-200">
      <span className="relative inline-flex">
        <span
          className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-full bg-elevated ring-[3px]"
          style={{ boxShadow: `0 0 0 3px ${profile.color}` }}
        >
          <AvatarImage src={profile.avatar} className="h-full w-full object-cover" />
        </span>
        <span className="absolute -bottom-1 -end-1 flex h-7 w-7 items-center justify-center rounded-full bg-canvas text-ink shadow-md ring-1 ring-edge">
          <Lock size={13} strokeWidth={2.4} />
        </span>
      </span>
      {pinIsElsewhere(profile) ? (
        <ArrivedLock owner={profile} target={profile} onSuccess={onSuccess} onCancel={onCancel} />
      ) : pinIsNeeded(profile) ? (
        <NewPin
          profile={profile}
          parent={parent}
          restored={restored}
          onSuccess={onSuccess}
          onCancel={onCancel}
        />
      ) : (
        <PinEntry
          title={t("Enter {name}'s PIN", { name: profile.name })}
          subtitle={t("Profile is locked. Enter the 4-digit PIN to continue.")}
          mode="verify"
          verify={pinCheck(targetHash)}
          onComplete={onSuccess}
          onBack={onCancel}
        />
      )}
    </div>
  );
}

function NewPin({
  profile,
  parent,
  restored,
  onSuccess,
  onCancel,
}: Parameters<typeof PasswordPrompt>[0]) {
  const t = useT();
  const language = useUiLanguage();
  const { profiles } = useProfiles();
  const { ask, leave, prove, save } = useNewPin(profile, parent, restored);
  const owner = parent || ask ? null : lockOwner(restored?.people ?? profiles);
  // Right after a restore a way in can't be kept yet: it is offered once Pier has started again.
  if (owner && !restored)
    return <ArrivedLock owner={owner} target={profile} onSuccess={onSuccess} onCancel={onCancel} />;
  if (ask)
    return (
      <PinEntry
        key="grown-up"
        title={
          ask.names.length === 1
            ? t("Enter {name}'s PIN", { name: ask.names[0] })
            : t("Grown-ups only")
        }
        subtitle={t("Only a grown-up can do this. Enter {names}'s PIN.", {
          names: new Intl.ListFormat(language, { type: "disjunction" }).format(ask.names),
        })}
        mode="verify"
        verify={ask.verify}
        onComplete={prove}
        onBack={onCancel}
      />
    );
  if (leave || owner)
    return (
      <div className="flex w-full flex-col gap-7">
        <button
          type="button"
          autoFocus
          onClick={onCancel}
          className="flex h-9 items-center gap-1.5 self-start rounded-lg px-2 text-[12.5px] font-medium text-ink-muted transition-colors hover:bg-elevated/40 hover:text-ink"
        >
          <ChevronLeft size={14} strokeWidth={2.2} className="dir-icon" />
          {t("common.back")}
        </button>
        <h1 className="text-balance text-center font-display text-[28px] font-medium tracking-tight text-ink">
          {t("Ask a grown-up to set {name}'s PIN.", { name: profile.name })}
        </h1>
      </div>
    );
  return (
    <PinEntry
      key="new"
      title={t("Set a PIN for {name}", { name: profile.name })}
      subtitle={t("Pick a 4-digit PIN. You'll be asked for it before this profile opens.")}
      mode="set"
      onComplete={async (pin) => {
        if (!(await save(pin))) return t("Could not save. Try again.");
        onSuccess();
      }}
      onBack={onCancel}
    />
  );
}
