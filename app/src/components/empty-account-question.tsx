import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { emitListToast } from "@/components/lists/list-toast";
import { ModalShell } from "@/components/modal-shell";
import { buttonClass } from "@/components/studio";
import { ADDON_LIST_SAVED } from "@/lib/addon-store";
import { findEmptyAccount } from "@/lib/addons-store/empty-account";
import {
  askEmptyAccount,
  answerEmptyAccount,
  getEmptyAccountQuestion,
  subscribeEmptyAccountQuestion,
} from "@/lib/addons-store/empty-account-question";
import { useAuth } from "@/lib/auth";
import { useBigPicture } from "@/lib/big-picture";
import { useT } from "@/lib/i18n";
import { useOnboarding } from "@/lib/onboarding";
import { useProfiles } from "@/lib/profiles";
import { useView } from "@/lib/view";

/** Adding several add-ons in a row is one change. */
const SETTLE_MS = 3_000;
const LISTED = 8;

/**
 * Pier never fills an account that answers "no add-ons" by itself, since that answer can be a
 * mistake. When it keeps saying so, this asks the person, once per account.
 */
export function EmptyAccountQuestion() {
  const { authKey } = useAuth();
  const { activeProfile, pickerOpen } = useProfiles();
  const { onboarded, welcomed } = useOnboarding();
  const { player } = useView();
  const tv = useBigPicture().active;
  const [saved, setSaved] = useState(0);
  const open = useSyncExternalStore(subscribeEmptyAccountQuestion, getEmptyAccountQuestion);
  const goodMoment =
    onboarded && welcomed && !pickerOpen && !!activeProfile && !activeProfile.kid && !player && !tv;

  useEffect(() => {
    const later = () => setSaved((n) => n + 1);
    window.addEventListener(ADDON_LIST_SAVED, later);
    return () => window.removeEventListener(ADDON_LIST_SAVED, later);
  }, []);

  useEffect(() => {
    if (!goodMoment) return;
    let stopped = false;
    const timer = window.setTimeout(() => {
      void findEmptyAccount().then((found) => {
        if (found && !stopped) askEmptyAccount(found);
      });
    }, SETTLE_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [goodMoment, authKey, activeProfile?.id, saved]);

  return open && goodMoment ? <Question key={open.account.key} open={open} /> : null;
}

function Question({ open }: { open: NonNullable<ReturnType<typeof getEmptyAccountQuestion>> }) {
  const t = useT();
  const studio = useIsStudio();
  const titleId = useId();
  const { account, busy } = open;
  const more = account.names.length - LISTED;
  const plain = "harbor-press-pop h-9 rounded-md px-4 text-[12.5px] font-semibold";

  const yes = async () => {
    const done = await answerEmptyAccount(true);
    if (done) emitListToast(t("Your add-ons are in your account now."));
    else
      emitListToast(
        t("That didn't work. Your add-ons are still here. Try again later."),
        "error",
        undefined,
        6000,
      );
  };

  return (
    <ModalShell
      closing={false}
      onDismiss={() => void answerEmptyAccount(false)}
      backdropClassName="bg-black/55"
      dismissOnBackdrop={false}
      width={460}
      labelledBy={titleId}
    >
      <div className="min-h-0 overflow-y-auto px-6 pt-6">
        <h2 id={titleId} className="text-balance text-[17px] font-semibold tracking-tight text-ink">
          {t("Your account looks empty. Put these add-ons in it?")}
        </h2>
        <ul className="mt-3 text-[13px] leading-relaxed text-ink-muted">
          {account.names.slice(0, LISTED).map((name, i) => (
            <li key={i} className="truncate">
              {name}
            </li>
          ))}
          {more > 0 && <li>{t("and {n} more", { n: more })}</li>}
        </ul>
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-subtle">
          {t("If you say no, nothing changes.")}
        </p>
      </div>
      <div className="flex items-center justify-end gap-3 px-6 pb-6 pt-5">
        <button
          type="button"
          autoFocus
          disabled={busy}
          onClick={() => void answerEmptyAccount(false)}
          className={
            studio
              ? buttonClass("secondary")
              : `${plain} bg-elevated text-ink-muted transition-colors hover:text-ink disabled:opacity-45`
          }
        >
          {t("No")}
        </button>
        <button
          type="button"
          aria-busy={busy || undefined}
          disabled={busy}
          onClick={() => void yes()}
          className={
            studio
              ? buttonClass("primary")
              : `${plain} bg-ink text-canvas transition-opacity hover:opacity-90 disabled:opacity-45`
          }
        >
          {t("Yes, put them in")}
        </button>
      </div>
    </ModalShell>
  );
}
