import { Delete, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBigPictureWindow, WINDOW_RING_CSS } from "@/lib/big-picture-window";
import { useT } from "@/lib/i18n";
import { captureFocusReturn } from "@/lib/keyboard-navigation";
import { isVisible } from "@/lib/keyboard-navigation/geometry";
import type { GrownUpPin } from "@/lib/grown-up-pin";
import { pinWaitText, usePinWait } from "@/lib/use-pin-wait";

type Mode =
  | { kind: "unlock"; onUnlock: () => void; onCancel: () => void }
  | { kind: "set"; onSet: (pin: string) => Promise<void>; onCancel: () => void }
  /** Only says who can go on. Nothing is typed. */
  | { kind: "note"; action: string; onAction: () => void; onCancel: () => void };

export function ParentalPinModal({
  mode,
  verify,
  kids = false,
  onTop = false,
  reason,
}: {
  mode: Mode;
  verify?: GrownUpPin["verify"];
  kids?: boolean;
  /** Above everything, the cover of a locked Harbor included. */
  onTop?: boolean;
  /** What the PIN is asked for, where it is not Settings. */
  reason?: string;
}) {
  const t = useT();
  const [stage, setStage] = useState<"enter" | "confirm">("enter");
  const [first, setFirst] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [waitLeft, lookAtWait] = usePinWait(verify?.wait);
  const waiting = waitLeft > 0;
  const note = mode.kind === "note";
  const closed = busy || waiting || note;

  // Read while rendering: the field below takes the focus before any effect runs.
  const [giveFocusBack] = useState(captureFocusReturn);
  useEffect(() => giveFocusBack, [giveFocusBack]);

  const rootRef = useRef<HTMLDivElement>(null);
  const bigPicture = useBigPictureWindow(rootRef, true, {
    level: onTop ? 2 : 0,
    onBack: mode.onCancel,
    onType: (key) => {
      if (/^\d$/.test(key)) {
        if (!closed) tap(key);
        return true;
      }
      if (key !== "Backspace" || pin.length === 0) return false;
      if (!closed) backspace();
      return true;
    },
  });

  // With a remote the ring is on the digits, and the field would bring up a keyboard of its own.
  const focus = () => {
    if (!bigPicture) inputRef.current?.focus();
  };

  useEffect(() => {
    const t = setTimeout(focus, 30);
    return () => clearTimeout(t);
  }, [stage, bigPicture]);

  const triggerShake = () => {
    setShake(true);
    setTimeout(() => setShake(false), 360);
  };

  useEffect(() => {
    if (pin.length !== 4 || mode.kind === "note") return;
    let cancelled = false;
    (async () => {
      if (closed) return;
      if (mode.kind === "unlock") {
        setBusy(true);
        const answer = await verify!(pin);
        if (cancelled) return;
        const { ok, message } =
          typeof answer === "boolean" ? { ok: answer, message: undefined } : answer;
        setBusy(false);
        if (ok) {
          mode.onUnlock();
        } else {
          lookAtWait();
          setError(message ?? t("Wrong PIN"));
          setPin("");
          triggerShake();
          focus();
        }
        return;
      }
      if (stage === "enter") {
        setFirst(pin);
        setPin("");
        setStage("confirm");
        setError(null);
        return;
      }
      if (pin !== first) {
        setError(t("PINs didn't match. Start over."));
        setFirst("");
        setPin("");
        setStage("enter");
        triggerShake();
        focus();
        return;
      }
      setBusy(true);
      await mode.onSet(pin);
      if (cancelled) return;
      setBusy(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [pin]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        mode.onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [mode]);

  const headerLabel =
    mode.kind !== "set"
      ? kids
        ? t("Grown-ups only")
        : t("Enter your PIN")
      : stage === "enter"
        ? t("Set a 4-digit PIN")
        : t("Confirm your PIN");
  const headerSub =
    mode.kind === "note"
      ? reason
      : mode.kind === "unlock"
        ? kids
          ? (reason ?? t("Ask a grown-up to enter the parent PIN."))
          : (reason ?? t("Parental controls are on. Enter your PIN to access settings."))
        : stage === "enter"
          ? (reason ?? t("You'll need this to access settings while controls are on."))
          : t("Type the same PIN one more time.");

  const tap = (digit: string) => {
    setError(null);
    setPin((p) => (p.length >= 4 ? p : p + digit));
    focus();
  };
  const backspace = () => {
    setError(null);
    setPin((p) => p.slice(0, -1));
    focus();
  };

  return createPortal(
    <div
      ref={rootRef}
      data-bp-overlay
      data-over-lock={onTop ? "" : undefined}
      className={`pointer-events-auto fixed inset-0 ${onTop ? "z-[9001]" : "z-[280]"} flex items-center justify-center bg-black/72 backdrop-blur-md animate-in fade-in duration-200`}
      onClick={(e) => {
        // The second click of a double click on what opened this lands here.
        if (e.target === e.currentTarget && e.detail < 2) mode.onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={headerLabel}
        onKeyDown={(e) => {
          if (e.defaultPrevented || e.key !== "Tab") return;
          const controls = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), [tabindex="0"]',
            ),
          ).filter(isVisible);
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (!first) {
            e.preventDefault();
            return;
          }
          if (e.shiftKey && e.target === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && e.target === last) {
            e.preventDefault();
            first.focus();
          }
        }}
        className={`relative flex w-full max-w-[420px] flex-col gap-7 overflow-hidden rounded-3xl px-9 pt-9 shadow-[0_30px_80px_-25px_rgba(0,0,0,0.85)] animate-in zoom-in-95 fade-in duration-200 ${
          kids ? "pb-24 text-white" : "modal-panel border border-edge-soft bg-elevated/95 pb-9"
        } ${shake ? "animate-[pin-shake_0.34s_ease]" : ""}`}
      >
        {kids && (
          <>
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#3aa6c4] via-[#1c789f] to-[#0c4a6e]" />
            <img
              src="/kids/doodles/lilbluewhale.png"
              alt=""
              draggable={false}
              className="pointer-events-none absolute -bottom-3 -right-3 h-24 w-auto opacity-90"
              style={{ transform: "scaleX(-1)" }}
            />
            <img
              src="/kids/doodles/lilpurpocto.png"
              alt=""
              draggable={false}
              className="pointer-events-none absolute -bottom-2 left-3 h-16 w-auto opacity-80"
            />
            <img
              src="/kids/doodles/lilorangestar2.png"
              alt=""
              draggable={false}
              className="pointer-events-none absolute right-6 top-5 h-8 w-auto opacity-90"
            />
          </>
        )}
        <div className="relative flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <h2
              className={`text-[19px] font-medium tracking-tight ${kids ? "font-display text-[22px] font-bold text-white" : "text-ink"}`}
            >
              {headerLabel}
            </h2>
            <p
              className={`text-[12.5px] leading-relaxed ${kids ? "text-white/85" : "text-ink-muted"}`}
            >
              {headerSub}
            </p>
          </div>
          <button
            onClick={mode.onCancel}
            data-window-cell="0,2"
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
              kids
                ? "bg-white/15 text-white/85 hover:bg-white/25 hover:text-white"
                : "bg-canvas/40 text-ink-subtle hover:bg-canvas/60 hover:text-ink"
            }`}
            aria-label={t("Cancel")}
          >
            <X size={16} />
          </button>
        </div>

        {mode.kind === "note" && (
          <button
            type="button"
            data-window-cell="1,0"
            data-window-start=""
            autoFocus={!bigPicture}
            onClick={mode.onAction}
            className={`relative h-12 w-full rounded-xl text-[15px] font-semibold transition-colors ${
              kids ? "bg-white text-[#0c4a6e] hover:bg-white/90" : "bg-ink text-canvas"
            }`}
          >
            {mode.action}
          </button>
        )}

        {!note && (
          <div className="relative flex flex-col items-center gap-5">
            <button
              type="button"
              onClick={focus}
              aria-label={t("Focus PIN entry")}
              dir="ltr"
              className="relative flex cursor-text items-center gap-3 rounded-full px-3 py-2"
            >
              <input
                ref={inputRef}
                type="tel"
                inputMode="numeric"
                pattern="[0-9]*"
                autoFocus={!bigPicture}
                autoComplete="one-time-code"
                maxLength={4}
                value={pin}
                readOnly={closed}
                onChange={(e) => {
                  if (closed) return;
                  const v = e.target.value.replace(/\D/g, "").slice(0, 4);
                  setError(null);
                  setPin(v);
                }}
                className="absolute inset-0 cursor-text rounded-full bg-transparent text-transparent caret-transparent outline-none [-webkit-text-security:disc] selection:bg-transparent"
                aria-label={t("PIN")}
              />
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={`pointer-events-none h-4 w-4 rounded-full ring-1 transition-all ${
                    pin.length > i
                      ? kids
                        ? "scale-110 bg-white ring-white"
                        : "scale-110 bg-ink ring-ink"
                      : kids
                        ? "bg-transparent ring-white/50"
                        : "bg-ink/20 ring-transparent"
                  }`}
                />
              ))}
            </button>
            {(waiting || error) && (
              <p
                className={`text-[12.5px] font-medium ${kids ? "text-amber-200" : "text-red-300"}`}
              >
                {waiting
                  ? t("Too many wrong PINs. Try again in {time}.", {
                      time: pinWaitText(waitLeft),
                    })
                  : error}
              </p>
            )}
            <div dir="ltr" className="grid grid-cols-3 gap-2.5 pt-1">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d, i) => (
                <PinKey
                  key={d}
                  cell={`${1 + Math.floor(i / 3)},${i % 3}`}
                  onClick={() => tap(d)}
                  disabled={closed}
                  kids={kids}
                >
                  {d}
                </PinKey>
              ))}
              <span className="h-12 w-12" />
              <PinKey cell="4,1" onClick={() => tap("0")} disabled={closed} kids={kids}>
                0
              </PinKey>
              <PinKey
                cell="4,2"
                onClick={backspace}
                disabled={closed || pin.length === 0}
                kids={kids}
                aria-label={t("Delete")}
              >
                <Delete size={18} strokeWidth={1.8} />
              </PinKey>
            </div>
          </div>
        )}

        {!bigPicture && !note && (
          <p
            className={`relative text-center text-[11.5px] ${kids ? "text-white/70" : "text-ink-subtle"}`}
          >
            {t("Type on your keyboard or tap the digits above.")}
          </p>
        )}
      </div>
      <style>{`
        ${WINDOW_RING_CSS}
        @keyframes pin-shake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-8px); }
          40% { transform: translateX(8px); }
          60% { transform: translateX(-5px); }
          80% { transform: translateX(5px); }
        }
      `}</style>
    </div>,
    document.body,
  );
}

function PinKey({
  cell,
  onClick,
  disabled,
  kids,
  children,
  ...rest
}: {
  /** Its row and column, for a remote. */
  cell: string;
  onClick: () => void;
  disabled?: boolean;
  kids?: boolean;
  children: React.ReactNode;
  "aria-label"?: string;
}) {
  return (
    <button
      type="button"
      data-window-cell={cell}
      data-window-start={cell === "1,0" ? "" : undefined}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-12 w-12 items-center justify-center rounded-full text-[20px] font-semibold tabular-nums transition-all active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
        kids
          ? "bg-white/15 text-white ring-1 ring-white/30 hover:bg-white/25"
          : "bg-canvas/55 text-ink ring-1 ring-edge-soft hover:bg-canvas/80"
      }`}
      {...rest}
    >
      {children}
    </button>
  );
}
