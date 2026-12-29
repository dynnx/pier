import { ChevronLeft, Delete } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { pinWaitText, usePinWait } from "@/lib/use-pin-wait";

type Stage = "enter" | "confirm";

export function PinEntry({
  title,
  subtitle,
  mode,
  onComplete,
  onBack,
  verify,
}: {
  title: string;
  subtitle: string;
  mode: "set" | "verify";
  /** Answers with what to say when it could not be done; then the PIN is asked for again. */
  onComplete: (pin: string) => Promise<string | void> | string | void;
  onBack: () => void;
  verify?: ((pin: string) => Promise<boolean | { ok: boolean; message?: string }>) & {
    /** Milliseconds until the PIN may be tried again. */
    wait?: () => number;
  };
}) {
  const t = useT();
  const [stage, setStage] = useState<Stage>("enter");
  const [first, setFirst] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [waitLeft, lookAtWait] = usePinWait(verify?.wait);
  const waiting = waitLeft > 0;
  const closed = busy || waiting;

  const focus = () => {
    try {
      inputRef.current?.focus();
    } catch {}
  };

  useEffect(() => {
    const id = setTimeout(focus, 40);
    return () => clearTimeout(id);
  }, [stage]);

  const triggerShake = () => {
    setShake(true);
    setTimeout(() => setShake(false), 360);
  };

  // Robust global keydown listener so typing digits on physical keyboard or numpad
  // works reliably regardless of focus, without dropping or duplicating characters.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (closed) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        setError(null);
        setPin((p) => {
          if (p.length >= 4) return p;
          const next = p + e.key;
          if (inputRef.current) inputRef.current.value = next;
          return next;
        });
      } else if (e.key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        setError(null);
        setPin((p) => {
          const next = p.slice(0, -1);
          if (inputRef.current) inputRef.current.value = next;
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [closed]);

  useEffect(() => {
    if (pin.length !== 4) return;
    let cancelled = false;
    const startOver = (message: string) => {
      setError(message);
      setFirst("");
      if (inputRef.current) inputRef.current.value = "";
      setPin("");
      setStage("enter");
      triggerShake();
      focus();
    };
    (async () => {
      if (closed) return;
      if (mode === "verify") {
        if (!verify) return;
        setBusy(true);
        const result = await verify(pin);
        if (cancelled) return;
        const isOk = typeof result === "boolean" ? result : Boolean(result?.ok);
        const failed = isOk ? await onComplete(pin) : null;
        if (cancelled) return;
        setBusy(false);
        if (failed) startOver(failed);
        if (!isOk) {
          lookAtWait();
          startOver(
            typeof result === "object" && result?.message ? result.message : t("Wrong PIN"),
          );
        }
        return;
      }
      if (stage === "enter") {
        setFirst(pin);
        if (inputRef.current) inputRef.current.value = "";
        setPin("");
        setStage("confirm");
        setError(null);
        return;
      }
      if (pin !== first) {
        startOver(t("PINs didn't match. Start over."));
        return;
      }
      setBusy(true);
      const failed = await onComplete(pin);
      if (cancelled) return;
      setBusy(false);
      if (failed) startOver(failed);
    })();
    return () => {
      cancelled = true;
    };
  }, [pin]);

  const tap = (digit: string) => {
    if (closed) return;
    setError(null);
    setPin((p) => {
      if (p.length >= 4) return p;
      const next = p + digit;
      if (inputRef.current) inputRef.current.value = next;
      return next;
    });
    focus();
  };

  const backspace = () => {
    setError(null);
    setPin((p) => {
      const next = p.slice(0, -1);
      if (inputRef.current) inputRef.current.value = next;
      return next;
    });
    focus();
  };

  const displayTitle = mode === "set" && stage === "confirm" ? t("Confirm your PIN") : title;
  const displaySub =
    mode === "set" && stage === "confirm" ? t("Type the same 4-digit PIN again.") : subtitle;

  return (
    <div
      onClick={focus}
      className="flex w-full max-w-[420px] mx-auto flex-col gap-7 animate-in fade-in slide-in-from-bottom-2 duration-200"
    >
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="flex h-9 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-ink-muted transition-colors hover:bg-elevated/40 hover:text-ink"
          aria-label={t("common.back")}
        >
          <ChevronLeft size={14} strokeWidth={2.2} className="dir-icon" />
          {t("common.back")}
        </button>
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-[11px] font-bold uppercase tracking-[0.32em] text-ink-subtle rtl:tracking-normal">
          {t("Profile PIN")}
        </span>
        <h1 className="font-display text-[28px] font-medium tracking-tight text-ink">
          {displayTitle}
        </h1>
        <p className="text-center text-[13.5px] text-ink-muted">{displaySub}</p>
      </div>

      <div
        className={`flex flex-col items-center gap-5 ${
          shake ? "animate-[pin-shake_0.34s_ease]" : ""
        }`}
      >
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
            autoFocus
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
              className={`pointer-events-none h-3.5 w-3.5 rounded-full ring-1 transition-all ${
                pin.length > i ? "scale-110 bg-ink ring-ink" : "bg-ink/20 ring-transparent"
              }`}
            />
          ))}
        </button>
        {(waiting || error) && (
          <p className="text-[12.5px] font-medium text-red-300">
            {waiting
              ? t("Too many wrong PINs. Try again in {time}.", { time: pinWaitText(waitLeft) })
              : error}
          </p>
        )}
        <div dir="ltr" className="grid grid-cols-3 gap-2.5 pt-1">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <PinKey key={d} onClick={() => tap(d)} disabled={closed}>
              {d}
            </PinKey>
          ))}
          <span className="h-12 w-12" />
          <PinKey onClick={() => tap("0")} disabled={closed}>
            0
          </PinKey>
          <PinKey
            onClick={backspace}
            disabled={closed || pin.length === 0}
            aria-label={t("Delete")}
          >
            <Delete size={18} strokeWidth={1.8} />
          </PinKey>
        </div>
      </div>

      <p className="text-center text-[11.5px] text-ink-subtle">
        {t("Type on your keyboard or tap the digits above.")}
      </p>
      <style>{`
        @keyframes pin-shake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-8px); }
          40% { transform: translateX(8px); }
          60% { transform: translateX(-5px); }
          80% { transform: translateX(5px); }
        }
      `}</style>
    </div>
  );
}

function PinKey({
  onClick,
  disabled,
  children,
  ...rest
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  "aria-label"?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-12 w-12 items-center justify-center rounded-full bg-canvas/55 text-[20px] font-medium tabular-nums text-ink ring-1 ring-edge-soft transition-all hover:bg-canvas/80 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
      {...rest}
    >
      {children}
    </button>
  );
}
