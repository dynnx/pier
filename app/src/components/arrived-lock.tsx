import { ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import { useNewPin } from "@/components/profile-picker/new-pin";
import { useBigPictureWindow, WINDOW_RING_CSS } from "@/lib/big-picture-window";
import { isArrivedLocked, isHeld } from "@/lib/cloud/arrived";
import { isChild } from "@/lib/cloud/locks";
import { codeFits, plainCode } from "@/lib/cloud/recovery-code";
import { loadRosterBook, rosterVersion, subscribeRosterBook } from "@/lib/cloud/roster-shelf";
import { lookAtGitHub } from "@/lib/cloud/runner";
import { passphraseLongEnough, sealState, subscribeSeal, unlockSeal } from "@/lib/cloud/sealed";
import { heldPin, recoveryCodeOf, unlock, type UnlockStep } from "@/lib/cloud/unlock";
import { useT, useUiLanguage } from "@/lib/i18n";
import { captureFocusReturn } from "@/lib/keyboard-navigation";
import { isVisible } from "@/lib/keyboard-navigation/geometry";
import { hasPin } from "@/lib/pin-needed";
import { forgetTries, noteTry, triesWait } from "@/lib/pin-tries";
import { hashProfilePassword, rememberProfilePin } from "@/lib/profile-password";
import { useProfiles, type Profile } from "@/lib/profiles";
import { pinWaitText, usePinWait } from "@/lib/use-pin-wait";

/** How often the account is looked at while another device is being asked. */
const LOOK_EVERY = 10_000;

type Page = "ways" | "passphrase" | "asking" | "code" | "wait" | "passed";

/** A point in time as people say it, such as "Thursday 9:15 PM". */
export const lockTime = (language: string, time: number): string =>
  new Intl.DateTimeFormat(language, { weekday: "long", hour: "numeric", minute: "2-digit" }).format(
    time,
  );

/**
 * Stands where a PIN is asked for that is only on another device (BUG 547, part B), and offers the
 * ways in. `owner`: whose lock it is. `target`: who is to be opened. A grown-up who gets in chooses a
 * PIN for this device first. Without a target something is only to be allowed: that is no matter for
 * other devices, whose yes is for a profile; `parent` can set a PIN here first.
 */
export function ArrivedLock({
  owner,
  target,
  parent = "",
  onSuccess,
  onCancel,
}: {
  owner: Profile;
  target: Profile | null;
  parent?: string;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const { profiles, updateProfile } = useProfiles();
  const { save } = useNewPin(target ?? owner, true);
  const version = useSyncExternalStore(subscribeRosterBook, rosterVersion, rosterVersion);
  const seal = useSyncExternalStore(subscribeSeal, sealState, sealState);
  const [page, setPage] = useState<Page>("ways");
  const now = profiles.find((one) => one.id === owner.id);

  const passed = () => {
    if (!target || isChild(target) || hasPin(target)) onSuccess();
    else setPage("passed");
  };

  // The PIN was taken off where it was, so nothing is in the way any more.
  const open = !!now && !isArrivedLocked(now) && !isHeld(now, profiles);
  useEffect(() => {
    if (open && page !== "passed") onSuccess();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, version]);

  if (page === "passed" && target)
    return (
      <ParentalPinModal
        mode={{
          kind: "set",
          onSet: async (pin) => {
            await save(pin);
            onSuccess();
          },
          onCancel,
        }}
        reason={t("Choose a PIN for {name} on this device.", { name: target.name })}
        onTop
      />
    );

  const book = loadRosterBook();
  const code = recoveryCodeOf(book, owner.id);
  // Only its own PIN comes out of the synced data.
  const byPassphrase =
    owner.id === target?.id && !isChild(owner) && (book.passphrase || seal.kind === "ready");
  const ways: { page: Page; label: string }[] = [
    ...(byPassphrase ? [{ page: "passphrase" as const, label: t("Enter sync passphrase") }] : []),
    ...(target ? [{ page: "asking" as const, label: t("Allow from another device") }] : []),
    ...(code ? [{ page: "code" as const, label: t("Use recovery code") }] : []),
  ];
  const back = () => setPage("ways");
  const [title, about] = !target
    ? [
        t("Grown-ups only"),
        t("A grown-up's PIN was set on another device. Set one for {name} here first.", {
          name: parent,
        }),
      ]
    : isChild(owner)
      ? [
          t("Leaving {name}'s profile needs a grown-up", { name: owner.name }),
          t("The PIN was set on another device."),
        ]
      : [t("{name} has a PIN", { name: owner.name }), t("It was set on another device.")];

  if (page === "passphrase")
    return (
      <Passphrase
        title={title}
        owner={owner}
        onBack={back}
        onPin={async (pin) => {
          // It is the same one as elsewhere, and is asked for now as always.
          rememberProfilePin(owner.id, pin);
          updateProfile(owner.id, { passwordHash: await hashProfilePassword(pin) });
        }}
      />
    );
  if (target && page === "asking")
    return <Asking title={title} owner={owner} target={target} onBack={back} onOpen={passed} />;
  if (target && page === "wait")
    return <Waiting title={title} owner={owner} target={target} onBack={back} onOpen={passed} />;
  if (page === "code" && code)
    return <Code title={title} code={code} onBack={back} onOpen={passed} />;
  return (
    <LockWindow title={title} about={about} onCancel={onCancel}>
      <div className="flex flex-col">
        {ways.map((way, i) => (
          <Way key={way.page} row={i + 1} label={way.label} onClick={() => setPage(way.page)} />
        ))}
        {target && (
          <Way
            row={ways.length + 1}
            quiet
            label={ways.length > 1 ? t("None of these works") : t("This doesn't work")}
            onClick={() => setPage("wait")}
          />
        )}
      </div>
      {ways.length === 0 && <Act onClick={onCancel}>{t("OK")}</Act>}
    </LockWindow>
  );
}

function Passphrase({
  title,
  owner,
  onBack,
  onPin,
}: {
  title: string;
  owner: Profile;
  onBack: () => void;
  onPin: (pin: string) => Promise<void>;
}) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [asks, setAsks] = useState(sealState().kind !== "ready");
  const [busy, setBusy] = useState(false);
  const alive = useAlive();

  const look = async (words: string | null) => {
    setBusy(true);
    setError(null);
    if (words !== null) await unlockSeal(words, async () => void (await lookAtGitHub()));
    const { kind, trouble } = sealState();
    if (kind !== "ready") {
      if (!alive.current) return;
      setBusy(false);
      setAsks(true);
      setError(
        kind === "wrong" && !trouble
          ? t("That passphrase isn't right. Try again.")
          : t("Your synced data couldn't be read. Check the internet and try again."),
      );
      return;
    }
    const found = await heldPin(owner.id);
    if (!alive.current) return;
    if (found.is === "pin") return onPin(found.pin);
    setBusy(false);
    setAsks(false);
    setError(
      found.is === "none"
        ? t("This profile's PIN isn't in your synced data. Use another way.")
        : t("Your synced data couldn't be read. Check the internet and try again."),
    );
  };
  useEffect(() => {
    if (!asks) void look(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!asks)
    return (
      <LockWindow title={title} onCancel={onBack} back>
        <Say error={!busy && !!error}>{busy || !error ? t("Looking at your account") : error}</Say>
        {!busy && <Act onClick={() => void look(null)}>{t("Try again")}</Act>}
      </LockWindow>
    );
  return (
    <Typed
      title={title}
      about={t("The PIN is in your synced data. Your sync passphrase opens it.")}
      label={t("Sync passphrase")}
      secret
      busy={busy}
      error={error}
      ready={passphraseLongEnough}
      onBack={onBack}
      onDone={(words) => void look(words)}
    />
  );
}

function Code({
  title,
  code,
  onBack,
  onOpen,
}: {
  title: string;
  code: NonNullable<ReturnType<typeof recoveryCodeOf>>;
  onBack: () => void;
  onOpen: () => void;
}) {
  const t = useT();
  const id = `code:${code.hash.slice(0, 12)}`;
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [left, lookAgain] = usePinWait(() => triesWait(id));
  const alive = useAlive();
  const check = async (typed: string) => {
    if (busy || triesWait(id) > 0) return;
    setWrong(false);
    // What can't be a code at all is no try.
    if (!plainCode(typed)) return setWrong(true);
    setBusy(true);
    noteTry(id);
    const fits = await codeFits(code, typed);
    if (fits) forgetTries(id);
    if (!alive.current) return;
    setBusy(false);
    if (fits) return onOpen();
    lookAgain();
    setWrong(true);
  };
  return (
    <Typed
      title={title}
      about={t("Enter this profile's recovery code.")}
      label={t("Recovery code")}
      busy={busy || left > 0}
      error={
        left > 0
          ? t("Try again in {time}", { time: pinWaitText(left) })
          : wrong
            ? t("That code isn't right. Try again.")
            : null
      }
      ready={(typed) => typed.trim().length > 0}
      onBack={onBack}
      onDone={(typed) => void check(typed)}
    />
  );
}

function Asking({ title, owner, target, onBack, onOpen }: StepPage) {
  const t = useT();
  const [step, setStep] = useState<UnlockStep | null>(null);
  const [turn, setTurn] = useState(0);
  const latest = useRef(onOpen);
  latest.current = onOpen;
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    const next = (first: boolean) => async () => {
      const got = await (first
        ? unlock.askToOpen(owner.id, target.id)
        : unlock.answerToAsking(owner.id, target.id));
      if (stopped) return;
      if (got.is === "open") return latest.current();
      // Without the internet for a moment the question still stands.
      const waits = got.is === "waiting" || (!first && got.is === "offline");
      setStep(waits ? { is: "waiting" } : got);
      if (waits) timer = window.setTimeout(next(false), LOOK_EVERY);
    };
    setStep(null);
    void next(true)();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [owner.id, target.id, turn]);
  const waits = !step || step.is === "waiting";
  return (
    <LockWindow title={title} onCancel={onBack} back>
      <Say>
        {!step
          ? t("Looking at your account")
          : step.is === "waiting"
            ? t("Open Pier on a device where you use this profile and allow it there.")
            : step.is === "offline"
              ? t("Connect to the internet to unlock this profile.")
              : step.is === "refused"
                ? t("It wasn't allowed.")
                : t("Nobody answered in time.")}
      </Say>
      {!waits && (
        <Act onClick={() => setTurn((n) => n + 1)}>
          {step.is === "offline" ? t("Try again") : t("Ask again")}
        </Act>
      )}
    </LockWindow>
  );
}

type StepPage = {
  title: string;
  owner: Profile;
  target: Profile;
  onBack: () => void;
  onOpen: () => void;
};

function Waiting({ title, owner, target, onBack, onOpen }: StepPage) {
  const t = useT();
  const language = useUiLanguage();
  const [step, setStep] = useState<UnlockStep | null>(null);
  const alive = useAlive();
  const look = async (starts: boolean) => {
    setStep(null);
    const got = await unlock.waitToOpen(owner.id, target.id, starts);
    if (!alive.current) return;
    if (got.is === "open") onOpen();
    else setStep(got);
  };
  useEffect(() => {
    void look(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner.id, target.id]);
  const at = (time: number) => lockTime(language, time);
  return (
    <LockWindow title={title} onCancel={onBack} back>
      <Say>
        {!step
          ? t("Looking at your account")
          : step.is === "offline"
            ? t("Connect to the internet to unlock this profile.")
            : step.is === "stopped"
              ? t("This was stopped on another device. You can ask again from {time}.", {
                  time: at(step.until),
                })
              : step.is === "runs"
                ? step.from === null
                  ? t(
                      "You can set a new PIN here from {time}. Any grown-up can stop it until then.",
                      {
                        time: at(step.until),
                      },
                    )
                  : step.name
                    ? t("{device} can open {name}'s profile from {time}.", {
                        device: step.from || t("Another device"),
                        name: step.name,
                        time: at(step.until),
                      })
                    : t("{device} can set a new PIN from {time}.", {
                        device: step.from || t("Another device"),
                        time: at(step.until),
                      })
                : t(
                    "In 24 hours you can set a new PIN here. Your updated devices are told, and any grown-up can stop it.",
                  )}
      </Say>
      {step?.is === "over" && <Act onClick={() => void look(true)}>{t("Start")}</Act>}
      {step?.is === "offline" && <Act onClick={() => void look(false)}>{t("Try again")}</Act>}
    </LockWindow>
  );
}

function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

/** One line to type something into. */
function Typed({
  title,
  about,
  label,
  secret = false,
  busy,
  error,
  ready,
  onBack,
  onDone,
}: {
  title: string;
  about: string;
  label: string;
  secret?: boolean;
  busy: boolean;
  error: string | null;
  ready: (words: string) => boolean;
  onBack: () => void;
  onDone: (words: string) => void;
}) {
  const t = useT();
  const [words, setWords] = useState("");
  const go = () => {
    if (!busy && ready(words)) onDone(words);
  };
  return (
    <LockWindow
      title={title}
      about={about}
      onCancel={onBack}
      back
      // The ring keeps every key on the TV, so what is typed there comes this way.
      onType={(key) => {
        if (key === "Backspace") {
          if (!words) return false;
          setWords((now) => [...now].slice(0, -1).join(""));
        } else if ([...key].length === 1) setWords((now) => now + key);
        else return false;
        return true;
      }}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <input
          type={secret ? "password" : "text"}
          aria-label={label}
          placeholder={label}
          autoComplete="off"
          autoCapitalize={secret ? "none" : "characters"}
          spellCheck={false}
          data-window-cell="1,0"
          data-window-start=""
          autoFocus
          value={words}
          onChange={(e) => setWords(e.target.value)}
          className="h-12 w-full rounded-xl border border-edge-soft bg-canvas/55 px-4 text-[15px] text-ink outline-none placeholder:text-ink-subtle focus:border-edge"
        />
        <p role="status" className="min-h-[19px] text-[12.5px] font-medium text-red-300">
          {error}
        </p>
        <Act row={2} submit disabled={busy || !ready(words)}>
          {t("Unlock")}
        </Act>
      </form>
    </LockWindow>
  );
}

const Say = ({ children, error = false }: { children: ReactNode; error?: boolean }) => (
  <p
    role="status"
    className={`text-[14px] leading-relaxed ${error ? "text-red-300" : "text-ink-muted"}`}
  >
    {children}
  </p>
);

function Act({
  row = 1,
  submit = false,
  disabled,
  onClick,
  children,
}: {
  row?: number;
  submit?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type={submit ? "submit" : "button"}
      disabled={disabled}
      data-window-cell={`${row},0`}
      data-window-start={submit ? undefined : ""}
      onClick={onClick}
      className="h-12 w-full rounded-xl bg-ink text-[15px] font-semibold text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function Way({
  row,
  label,
  quiet = false,
  onClick,
}: {
  row: number;
  label: string;
  quiet?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-window-cell={`${row},0`}
      data-window-start={row === 1 ? "" : undefined}
      onClick={onClick}
      className={`flex min-h-12 items-center justify-between gap-3 rounded-lg px-2 py-3 text-start text-[15px] transition-colors hover:bg-canvas/50 ${
        quiet ? "text-ink-muted" : "font-medium text-ink"
      }`}
    >
      {label}
      <ChevronRight size={16} className="dir-icon shrink-0 text-ink-subtle" />
    </button>
  );
}

/** Above everything, for the mouse, the keyboard and a remote. */
export function LockWindow({
  title,
  about,
  onCancel,
  back = false,
  onType,
  children,
}: {
  title: string;
  about?: string;
  onCancel: () => void;
  /** Closing it goes one page back. */
  back?: boolean;
  onType?: (key: string) => boolean;
  children: ReactNode;
}) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [giveFocusBack] = useState(captureFocusReturn);
  useEffect(() => giveFocusBack, [giveFocusBack]);
  const bigPicture = useBigPictureWindow(rootRef, true, { level: 2, onBack: onCancel, onType });
  useEffect(() => {
    if (bigPicture || boxRef.current?.contains(document.activeElement)) return;
    (boxRef.current?.querySelector<HTMLElement>("[data-window-start]") ?? boxRef.current)?.focus();
  }, [bigPicture]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  return createPortal(
    <div
      ref={rootRef}
      data-bp-overlay
      className="pointer-events-auto fixed inset-0 z-[9001] flex items-center justify-center bg-black/72 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && e.detail < 2) onCancel();
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        // Its lines are read from the sofa there.
        style={bigPicture ? { zoom: 1.5 } : undefined}
        onKeyDown={(e) => {
          if (e.defaultPrevented || e.key !== "Tab") return;
          const controls = [
            ...e.currentTarget.querySelectorAll<HTMLElement>(
              "button:not([disabled]), input:not([disabled])",
            ),
          ].filter(isVisible);
          const first = controls[0];
          const last = controls[controls.length - 1];
          const edge = e.shiftKey ? first : last;
          if (first && e.target !== edge && e.target !== e.currentTarget) return;
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }}
        className="modal-panel relative flex w-full max-w-[420px] flex-col gap-6 overflow-hidden rounded-3xl border border-edge-soft bg-elevated/95 p-9 shadow-[0_30px_80px_-25px_rgba(0,0,0,0.85)] outline-none"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-[19px] font-medium tracking-tight text-ink">{title}</h2>
            {about && <p className="text-[12.5px] leading-relaxed text-ink-muted">{about}</p>}
          </div>
          <button
            type="button"
            onClick={onCancel}
            data-window-cell="0,2"
            aria-label={back ? t("common.back") : t("Cancel")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-canvas/40 text-ink-subtle transition-colors hover:bg-canvas/60 hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
      <style>{WINDOW_RING_CSS}</style>
    </div>,
    document.body,
  );
}
