import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bubbles, useMoreTime, type CurfewLockProps } from "@/components/curfew-guard";
import { HarborMark } from "@/components/icons/harbor-mark";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import { useProfiles } from "@/lib/profiles";
import { pushBpBack } from "./bp-back";
import { useBpT } from "./bp-i18n";
import { setBpFocus } from "./use-bp-focus";

const ROOT = "[data-bp-root]:not([data-bp-player-surface])";
const BTN =
  "h-[clamp(52px,7vh,78px)] rounded-full px-[clamp(24px,2.2vw,44px)] text-[clamp(16px,2.2vh,24px)] font-semibold";

/** Google TV's "Time's up" screen: the curfew-guard.tsx one needs a mouse or a keyboard. */
export function BpCurfewLock(props: CurfewLockProps) {
  const { pickerOpen } = useProfiles();
  const [root, setRoot] = useState<HTMLElement | null>(null);

  // A child who starts Pier after the time is up is here before Home is drawn.
  useEffect(() => {
    const find = () => setRoot(document.querySelector<HTMLElement>(ROOT));
    find();
    const timer = window.setInterval(find, 400);
    return () => window.clearInterval(timer);
  }, []);

  // "Who is watching?" covers the whole screen, and this one is back when it closes.
  if (!root || pickerOpen) return null;
  return createPortal(<Lock {...props} />, root);
}

function Lock({ profile, onUnlock, onSwitch }: CurfewLockProps) {
  const t = useBpT();
  const { pin, names, line } = useMoreTime(profile);
  const ask = !pin
    ? null
    : !names
      ? t("Enter parent PIN")
      : pin.parent
        ? t("Enter PIN")
        : t("Enter {name}'s PIN", { name: names });
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);

  // Home may finish loading behind this and take the focus, and OK would then press what is there.
  useEffect(() => {
    if (asking) return;
    const keep = () => {
      if (box.current?.querySelector("[data-bp-focus='true']")) return;
      const first = box.current?.querySelector<HTMLElement>(
        "[data-bp-focusable]:not([data-bp-disabled='true'])",
      );
      if (first) setBpFocus(first, { silent: true });
    };
    const timer = window.setInterval(keep, 250);
    return () => window.clearInterval(timer);
  }, [asking]);

  // There is no way back from here but the two buttons.
  useEffect(
    () =>
      pushBpBack(() => {
        setAsking(false);
        return true;
      }),
    [],
  );

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label={t("Time's up!")}
      data-bp-dialog
      className="absolute inset-0 z-[90] flex flex-col items-center justify-center overflow-hidden bg-[var(--bp-void)] text-center text-white"
    >
      <TimeIsUp line={line} ask={ask} onAsk={() => setAsking(true)} onSwitch={onSwitch} />
      {asking && pin && (
        <ParentalPinModal
          mode={{ kind: "unlock", onUnlock, onCancel: () => setAsking(false) }}
          verify={pin.verify}
          reason={names ? line : undefined}
          kids
          onTop
        />
      )}
    </div>
  );
}

function TimeIsUp({
  line,
  ask,
  onAsk,
  onSwitch,
}: {
  line: string;
  /** The button for the PIN; none while nobody has one. */
  ask: string | null;
  onAsk: () => void;
  onSwitch: () => void;
}) {
  const t = useBpT();
  const [first, setFirst] = useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (first) setBpFocus(first, { silent: true });
  }, [first]);

  return (
    <>
      <div className="absolute inset-0 bg-gradient-to-b from-[#3aa6c4] via-[#1c789f] to-[#0a3d5c]">
        <Bubbles />
        <img
          src="/kids/doodles/liloctored.png"
          alt=""
          className="absolute bottom-[14%] left-[8%] h-[clamp(96px,16vh,170px)] w-auto opacity-80"
        />
        <img
          src="/kids/doodles/lilpurpocto.png"
          alt=""
          className="absolute bottom-[10%] right-[10%] h-[clamp(80px,14vh,150px)] w-auto opacity-70"
        />
      </div>
      <HarborMark className="relative h-[clamp(80px,14vh,150px)] w-[clamp(80px,14vh,150px)]" />
      <h1 className="relative mt-[2vh] font-display text-[clamp(44px,9vh,100px)] font-bold leading-none tracking-tight">
        {t("Time's up!")}
      </h1>
      <p className="relative mt-[2.4vh] max-w-[34em] text-[clamp(17px,2.6vh,28px)] font-medium leading-relaxed">
        {t(
          "The ship is sailing away. Thanks for watching with Pier, it's time to listen to your grown-ups.",
        )}
      </p>
      <p className="relative mt-[2vh] text-[clamp(15px,2.1vh,22px)] text-white/85">{line}</p>
      <div data-bp-row className="relative !mt-[6vh] flex justify-center gap-[clamp(12px,1vw,20px)]">
        {ask && (
          <button
            ref={setFirst}
            type="button"
            data-bp-focusable
            data-bp-chip
            onClick={onAsk}
            className={`${BTN} bg-white/20`}
          >
            {ask}
          </button>
        )}
        <button
          ref={ask ? undefined : setFirst}
          type="button"
          data-bp-focusable
          data-bp-chip
          onClick={onSwitch}
          className={`${BTN} bg-white/20`}
        >
          {t("Switch profile")}
        </button>
      </div>
    </>
  );
}
