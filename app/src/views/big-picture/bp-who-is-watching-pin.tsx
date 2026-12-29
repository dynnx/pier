import { ChevronLeft, Delete, Lock } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { pinWait, tryPin, type PinCheck } from "@/lib/pin-tries";
import { usePinWait } from "@/lib/use-pin-wait";
import { nuvioPinWait, verifyNuvioPin } from "@/lib/nuvio/nuvio-profiles";
import { ArrivedLock } from "@/components/arrived-lock";
import { useNewPin, type RestoredPeople } from "@/components/profile-picker/new-pin";
import { useUiLanguage } from "@/lib/i18n";
import { lockOwner } from "@/lib/cloud/arrived";
import { pinIsElsewhere, pinIsNeeded } from "@/lib/pin-needed";
import { profileInitials, useProfiles, type Profile } from "@/lib/profiles";
import { useBpT } from "./bp-i18n";
import { setBpFocus } from "./use-bp-focus";
import { bpWhoPrefersReducedMotion } from "./bp-who-is-watching-logic";

const PIN_LENGTH = 4;

/** The Nuvio profile this is, whose PIN Nuvio keeps; null for any other. */
const nuvioSlot = (id: string): number | null =>
  id.startsWith("nuvio-") ? parseInt(id.replace("nuvio-", ""), 10) : null;

const KEY_CLASS =
  "grid place-items-center rounded-[var(--bp-r-md)] border border-[var(--bp-edge)] bg-[var(--bp-panel)] [[data-bp-studio]_&]:border-transparent [[data-bp-studio]_&]:bg-[var(--bp-panel-2)] font-semibold text-ink outline-none";

/** The grown-up's PIN of a child's profile, which is never the child's own. */
export function BpParentPin({
  child,
  hash,
  reason,
  onCancel,
  onSuccess,
}: {
  child: Profile;
  hash: string;
  reason?: string;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  return (
    <BpWhoPin
      parent
      // Its own name: this is no PIN of Nuvio's.
      profile={{ ...child, id: `parent:${child.id}`, passwordHash: hash }}
      reason={reason}
      onCancel={onCancel}
      onSuccess={onSuccess}
    />
  );
}

/** The PIN of any grown-up or any child's parent PIN: `check` takes them all. */
export function BpGrownUpPin({
  child,
  check,
  onCancel,
  onSuccess,
}: {
  child: Profile;
  check: PinCheck;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  return (
    <BpWhoPin
      parent
      // Its own name: whether the child's own PIN is set, or on another device, plays no part.
      profile={{ ...child, id: `parent:${child.id}` }}
      anyOf={check}
      onCancel={onCancel}
      onSuccess={onSuccess}
    />
  );
}

export function BpWhoPin({
  profile,
  parent = false,
  reason,
  parentPassed = false,
  restored,
  anyOf,
  onCancel,
  onSuccess,
}: {
  profile: Profile;
  parent?: boolean;
  /** Why the parent PIN is asked for. */
  reason?: string;
  /** The parent PIN of the child who was here was typed for this. */
  parentPassed?: boolean;
  /** For somebody of a backup that was just restored. */
  restored?: RestoredPeople;
  /** Takes the PIN instead of the profile's own. */
  anyOf?: PinCheck;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const t = useBpT();
  const language = useUiLanguage();
  const { profiles } = useProfiles();
  const hash = profile.passwordHash ?? "";
  const ref = useRef<HTMLDivElement | null>(null);
  const [reduce] = useState(bpWhoPrefersReducedMotion);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  const [blink, setBlink] = useState(false);
  const slot = nuvioSlot(profile.id);
  const newPin = useNewPin(profile, parentPassed, restored);
  const needed = !parent && pinIsNeeded(profile);
  const ask = needed ? newPin.ask : null;
  const lock = needed && !ask && !parentPassed ? lockOwner(restored?.people ?? profiles) : null;
  // Right after a restore a way in can't be kept yet: it is offered once Pier has started again.
  const leave = needed && (newPin.leave || (!!restored && !!lock));
  const [first, setFirst] = useState<string | null>(null);
  const [differed, setDiffered] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  // Wrong PINs count together with those typed anywhere else in Pier, and a restart forgets none.
  const waitNow = useCallback(
    () =>
      anyOf
        ? (anyOf.wait?.() ?? 0)
        : slot !== null
          ? nuvioPinWait(slot)
          : ask
            ? (ask.verify.wait?.() ?? 0)
            : hash && !needed
              ? pinWait(hash)
              : 0,
    [anyOf, ask, hash, needed, slot],
  );
  const [secondsLeft, lookAtWait] = usePinWait(waitNow);
  const cooling = secondsLeft > 0;

  // The route-level seed pass is keyed on the shell's routeKey and this view
  // opens inside the layer that is already up, so it has to seed itself.
  useEffect(() => {
    const id = window.setTimeout(() => {
      const first = ref.current?.querySelector<HTMLElement>(
        "[data-bp-focusable]:not([data-bp-disabled='true'])",
      );
      if (first) setBpFocus(first, { silent: true });
    }, 30);
    return () => window.clearTimeout(id);
  }, [cooling]);

  const reject = useCallback(() => {
    if (reduce) {
      setBlink(true);
      window.setTimeout(() => setBlink(false), 140);
      return;
    }
    setShake(true);
    window.setTimeout(() => setShake(false), 400);
  }, [reduce]);

  const check = useCallback(
    async (candidate: string) => {
      setDiffered(false);
      setNotSaved(false);
      if (needed && !ask) {
        setPin("");
        if (first === null) setFirst(candidate);
        else if (first !== candidate) {
          setFirst(null);
          setDiffered(true);
          reject();
        } else {
          setBusy(true);
          if (await newPin.save(candidate)) return onSuccess();
          setBusy(false);
          setFirst(null);
          setNotSaved(true);
          reject();
        }
        return;
      }
      setBusy(true);
      if (ask) {
        const answer = await ask.verify(candidate);
        setBusy(false);
        setPin("");
        if (typeof answer === "boolean" ? answer : answer.ok) return newPin.prove();
        lookAtWait();
        if (waitNow() === 0) reject();
        return;
      }
      const ok = anyOf
        ? await anyOf(candidate)
        : slot !== null
          ? (await verifyNuvioPin(slot, candidate)).unlocked
          : await tryPin(candidate, hash);
      setBusy(false);
      if (ok) {
        onSuccess();
        return;
      }
      setPin("");
      lookAtWait();
      if (waitNow() === 0) reject();
    },
    [anyOf, ask, first, hash, lookAtWait, needed, newPin, onSuccess, reject, slot, waitNow],
  );

  const press = useCallback(
    (digit: string) => {
      if (busy || cooling) return;
      const next = `${pin}${digit}`.slice(0, PIN_LENGTH);
      setPin(next);
      if (next.length === PIN_LENGTH) void check(next);
    },
    [busy, check, cooling, pin],
  );

  const [arrived] = useState(() => !anyOf && pinIsElsewhere(profile));
  // Its PIN was taken off on the other device while this was open.
  const opens = arrived && !profile.passwordHash;
  useEffect(() => {
    if (opens) onSuccess();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opens]);

  if (!anyOf && !profile.passwordHash) return null;
  const owner = anyOf ? null : pinIsElsewhere(profile) ? profile : restored ? null : lock;
  if (owner)
    return <ArrivedLock owner={owner} target={profile} onSuccess={onSuccess} onCancel={onCancel} />;

  const title = anyOf
    ? t("Grown-ups only")
    : parent
      ? t("Parent PIN")
      : leave
        ? t("Ask a grown-up to set {name}'s PIN.", { name: profile.name })
        : ask
          ? ask.names.length === 1
            ? t("Enter {name}'s PIN", { name: ask.names[0] })
            : t("Grown-ups only")
          : needed
            ? first === null
              ? t("Set a PIN for {name}", { name: profile.name })
              : t("Confirm your PIN")
            : t("Enter {name}'s PIN", { name: profile.name });
  const about = anyOf
    ? t("Enter a grown-up's PIN or the parent PIN.")
    : parent
      ? (reason ?? t("Ask a grown-up to enter the parent PIN."))
      : ask
        ? t("Only a grown-up can do this. Enter {names}'s PIN.", {
            names: new Intl.ListFormat(language, { type: "disjunction" }).format(ask.names),
          })
        : notSaved
          ? t("Could not save. Try again.")
          : differed
            ? t("PINs didn't match. Start over.")
            : needed
              ? first === null
                ? t("Pick a 4-digit PIN. You'll be asked for it before this profile opens.")
                : t("Type the same 4-digit PIN again.")
              : t("Profile is locked. Enter the 4-digit PIN to continue.");
  const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

  return (
    <div
      ref={ref}
      data-bp-who-shake={shake ? "true" : undefined}
      style={{ opacity: blink ? 0.35 : 1 }}
      className="flex flex-col items-center gap-[clamp(16px,2.2vh,34px)]"
    >
      <span
        className="grid place-items-center overflow-hidden rounded-full [[data-bp-studio]_&]:!shadow-none"
        style={{
          height: "clamp(74px, 8vh, 124px)",
          width: "clamp(74px, 8vh, 124px)",
          background: parent ? "var(--bp-panel-2)" : profile.color,
          boxShadow: parent
            ? undefined
            : `0 0 0 2px color-mix(in oklab, ${profile.color} 62%, transparent)`,
        }}
      >
        {parent ? (
          <Lock aria-hidden size="42%" strokeWidth={2.2} className="text-ink" />
        ) : profile.avatar ? (
          <img
            src={profile.avatar}
            alt=""
            draggable={false}
            className="h-full w-full object-cover"
          />
        ) : (
          <span
            aria-hidden
            className="font-display font-semibold text-[var(--color-canvas)]"
            style={{ fontSize: "clamp(26px, 3vh, 44px)", lineHeight: 1 }}
          >
            {profileInitials(profile.name)}
          </span>
        )}
      </span>

      <div className="flex flex-col items-center gap-[clamp(6px,0.9vh,13px)]">
        <h2
          className="font-display text-ink"
          style={{ fontSize: "clamp(19px, 2.6vh, 38px)", fontWeight: 500, lineHeight: 1.1 }}
        >
          {title}
        </h2>
        {!leave && (
          <p className="text-ink-muted" style={{ fontSize: "clamp(13px, 1.7vh, 22px)" }}>
            {cooling
              ? t("Too many tries. Try again in {seconds}s.", { seconds: secondsLeft })
              : about}
          </p>
        )}
      </div>

      {leave ? (
        <button
          type="button"
          data-bp-focusable
          data-bp-chip
          onClick={onCancel}
          className={`${KEY_CLASS} px-[clamp(22px,2.4vw,40px)]`}
          style={{ height: "clamp(56px, 6vh, 84px)", fontSize: "clamp(17px, 2.2vh, 26px)" }}
        >
          {t("common.back")}
        </button>
      ) : (
        <>
          <div dir="ltr" className="flex items-center gap-[clamp(10px,1.2vh,18px)]" aria-hidden>
            {Array.from({ length: PIN_LENGTH }, (_, i) => (
              <span
                key={i}
                className="rounded-full"
                style={{
                  height: "clamp(13px, 1.5vh, 21px)",
                  width: "clamp(13px, 1.5vh, 21px)",
                  background: i < pin.length ? "var(--bp-touch)" : "var(--bp-edge-2)",
                }}
              />
            ))}
          </div>

          <div
            dir="ltr"
            data-bp-grid
            className="grid grid-cols-3 gap-[clamp(10px,1.3vh,20px)]"
            style={{ gridAutoRows: "clamp(56px, 6vh, 84px)" }}
          >
            {digits.map((d) => (
              <button
                key={d}
                type="button"
                data-bp-focusable
                data-bp-key
                data-bp-disabled={cooling ? "true" : undefined}
                disabled={cooling}
                onClick={() => press(d)}
                className={KEY_CLASS}
                style={{ width: "clamp(56px, 6vh, 84px)", fontSize: "clamp(20px, 2.6vh, 36px)" }}
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              data-bp-focusable
              data-bp-key
              data-bp-disabled={cooling ? "true" : undefined}
              disabled={cooling}
              aria-label={t("Delete")}
              onClick={() => setPin((p) => p.slice(0, -1))}
              className={KEY_CLASS}
              style={{ width: "clamp(56px, 6vh, 84px)" }}
            >
              <Delete size="42%" strokeWidth={2.2} />
            </button>
            <button
              type="button"
              data-bp-focusable
              data-bp-key
              data-bp-disabled={cooling ? "true" : undefined}
              disabled={cooling}
              onClick={() => press("0")}
              className={KEY_CLASS}
              style={{ width: "clamp(56px, 6vh, 84px)", fontSize: "clamp(20px, 2.6vh, 36px)" }}
            >
              0
            </button>
            <button
              type="button"
              data-bp-focusable
              data-bp-key
              aria-label={t("common.back")}
              onClick={onCancel}
              className={KEY_CLASS}
              style={{ width: "clamp(56px, 6vh, 84px)" }}
            >
              <ChevronLeft size="46%" strokeWidth={2.2} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
