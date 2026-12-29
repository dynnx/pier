import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { HarborMark } from "@/components/icons/harbor-mark";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import { useBigPictureWindow, WINDOW_RING_CSS } from "@/lib/big-picture-window";
import { castTime } from "@/lib/cast-time-source";
import {
  curfewLeft,
  curfewToday,
  loadCurfew,
  saveCurfew,
  withMoreTime,
  type CurfewRecord,
} from "@/lib/curfew";
import { moreTimePin } from "@/lib/grown-up-pin";
import { useT, useUiLanguage } from "@/lib/i18n";
import { nuvioPinsCheck } from "@/lib/nuvio/nuvio-profiles";
import { pinWaitText, usePinWait } from "@/lib/use-pin-wait";
import { useProfiles, type Profile } from "@/lib/profiles";
import { lookAtRunningTime } from "@/lib/running-time";
import { useView } from "@/lib/view";

export type CurfewLockProps = {
  profile: Profile;
  onUnlock: () => void;
  onSwitch: () => void;
};

/** The PIN that ends "Time's up!", when there is one, whose it is, and the line that asks for it. */
export function useMoreTime(child: Profile): {
  pin: ReturnType<typeof moreTimePin>;
  names: string;
  line: string;
} {
  const t = useT();
  const language = useUiLanguage();
  const { profiles } = useProfiles();
  const pin = useMemo(
    () => moreTimePin(profiles, child, child.id.startsWith("nuvio-") ? nuvioPinsCheck : undefined),
    [profiles, child],
  );
  const names = new Intl.ListFormat(language, { type: "disjunction" }).format(pin?.names ?? []);
  const line = !pin
    ? t("Ask a grown-up to switch profiles.")
    : !names
      ? t("A grown-up can enter the parent PIN for 30 more minutes.")
      : pin.parent
        ? t("Enter the parent PIN or {names}'s PIN.", { names })
        : t("Only a grown-up can do this. Enter {names}'s PIN.", { names });
  return { pin, names, line };
}

/** `Lock` is the screen itself: the television brings one that a remote can use. */
export function CurfewGuard({
  Lock = CurfewLockdown,
}: {
  Lock?: ComponentType<CurfewLockProps>;
} = {}) {
  const { activeProfile, profiles, pickerOpen, openPicker } = useProfiles();
  const { player, exitPlayer } = useView();
  const profileId = activeProfile?.id ?? null;
  const limit = activeProfile?.kid?.curfewMinutes ?? null;

  const [rec, setRec] = useState<CurfewRecord>(() =>
    profileId ? loadCurfew(profileId) : { date: "", seconds: 0, unlocked: false },
  );

  useEffect(() => {
    if (profileId) setRec(loadCurfew(profileId));
  }, [profileId]);

  const locked = curfewLeft(rec, limit) <= 0;

  useEffect(() => {
    if (!profileId || !limit || locked || !player) return;
    const id = window.setInterval(() => {
      setRec((r) => {
        const today = curfewToday(profileId, r);
        const next = { ...today, seconds: today.seconds + 1 };
        saveCurfew(profileId, next);
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [profileId, limit, locked, player]);

  // A film they sent to another screen counts too when the player is closed here.
  const look = () =>
    castTime().tick({
      child: activeProfile?.kid ? activeProfile.id : null,
      watching: player && limit ? profileId : null,
      left: (id) =>
        curfewLeft(
          id === profileId ? curfewToday(id, rec) : loadCurfew(id),
          profiles.find((one) => one.id === id)?.kid?.curfewMinutes ?? null,
        ),
      count: (id, seconds) => {
        const add = (was: CurfewRecord) => {
          const next = { ...was, seconds: was.seconds + seconds };
          saveCurfew(id, next);
          return next;
        };
        if (id === profileId) setRec((r) => add(curfewToday(id, r)));
        else add(loadCurfew(id));
      },
    });
  const lookRef = useRef(look);
  lookRef.current = look;
  useEffect(() => {
    const id = window.setInterval(() => lookRef.current(), 1000);
    return () => window.clearInterval(id);
  }, []);

  // The next day begins with new time, and without the PIN of the day before.
  useEffect(() => {
    if (!profileId || !limit) return;
    const lookAtDay = () =>
      void lookAtRunningTime().then(() => setRec((r) => curfewToday(profileId, r)));
    lookAtDay();
    const id = window.setInterval(lookAtDay, 30_000);
    return () => window.clearInterval(id);
  }, [profileId, limit]);

  useEffect(() => {
    if (locked && player) exitPlayer();
  }, [locked, player, exitPlayer]);

  if (!locked || !limit || !profileId || !activeProfile) return null;
  // The list of profiles is under this. Closing it brings this back.
  if (pickerOpen) return null;

  return (
    <Lock
      profile={activeProfile}
      onUnlock={() => {
        const next = withMoreTime(curfewToday(profileId, rec), limit);
        saveCurfew(profileId, next);
        setRec(next);
      }}
      onSwitch={() => openPicker({ kind: "list" })}
    />
  );
}

export function CurfewLockdown({ profile, onUnlock, onSwitch }: CurfewLockProps) {
  const t = useT();
  const { pin: asked, names, line } = useMoreTime(profile);
  const [pin, setPin] = useState("");
  const [error, setError] = useState(false);
  const [waitLeft, lookAtWait] = usePinWait(asked?.verify.wait);
  const [asking, setAsking] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const bigPicture = useBigPictureWindow(rootRef, true, {});

  const submit = async (val: string) => {
    if (!asked) return;
    const answer = await asked.verify(val);
    if (typeof answer === "boolean" ? answer : answer.ok) {
      onUnlock();
    } else {
      lookAtWait();
      setError(true);
      setPin("");
      window.setTimeout(() => setError(false), 600);
    }
  };

  return createPortal(
    // z-[1000], above the Big Picture portal at z-[900]. A curfew lockout is the one
    // surface in the app that must be topmost on every entry: at z-[300] it painted
    // UNDERNEATH Big Picture, so on the television shell it would have been mounted,
    // running and completely invisible, which is the appearance of child safety without
    // any of it.
    <div
      ref={rootRef}
      data-bp-overlay
      className="fixed inset-0 z-[1000] flex flex-col items-center justify-center overflow-hidden bg-gradient-to-b from-[#3aa6c4] via-[#1c789f] to-[#0a3d5c] px-8 text-center text-white"
    >
      <style>{WINDOW_RING_CSS}</style>
      <Bubbles />
      <div className="curfew-bob pointer-events-none absolute bottom-[14%] left-[8%]">
        <img
          src="/kids/doodles/liloctored.png"
          alt=""
          draggable={false}
          className="h-24 w-auto opacity-80"
        />
      </div>
      <img
        src="/kids/doodles/lilpurpocto.png"
        alt=""
        draggable={false}
        className="pointer-events-none absolute bottom-[10%] right-[10%] h-20 w-auto opacity-70"
      />

      <HarborMark className="curfew-sail relative h-24 w-24" />
      <h1 className="relative mt-4 font-display text-[clamp(40px,7vw,72px)] font-bold leading-none tracking-tight drop-shadow-[0_3px_12px_rgba(0,0,0,0.35)]">
        {t("Time's up!")}
      </h1>
      <p className="relative mt-4 max-w-md text-[18px] font-medium leading-relaxed text-white/90">
        {t(
          "The ship is sailing away. Thanks for watching with Pier, it's time to listen to your grown-ups.",
        )}
      </p>

      {asked && bigPicture ? (
        <button
          type="button"
          data-window-cell="0,0"
          onClick={() => setAsking(true)}
          className="relative mt-9 h-11 rounded-full bg-white px-6 text-[14px] font-bold text-[#0c4a6e]"
        >
          {t("Enter PIN")}
        </button>
      ) : asked ? (
        <div className="relative mt-9 flex flex-col items-center gap-3">
          <input
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={4}
            autoFocus
            value={pin}
            readOnly={waitLeft > 0}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 4);
              setPin(v);
              if (v.length === 4) void submit(v);
            }}
            placeholder="••••"
            className={`h-14 w-44 rounded-2xl border-2 bg-white/15 text-center text-[28px] font-bold tracking-[0.4em] text-white placeholder-white/40 outline-none transition-colors ${
              error ? "curfew-shake border-red-300" : "border-white/40 focus:border-white"
            }`}
          />
          <span className="text-[13px] text-white/75">
            {waitLeft > 0
              ? t("Too many wrong PINs. Try again in {time}.", { time: pinWaitText(waitLeft) })
              : line}
          </span>
        </div>
      ) : (
        <p className="relative mt-8 text-[14px] text-white/80">{line}</p>
      )}

      <button
        type="button"
        data-window-cell="1,0"
        onClick={onSwitch}
        className="relative mt-7 h-11 rounded-full bg-white/15 px-6 text-[14px] font-bold text-white ring-1 ring-white/30 transition-colors hover:bg-white/25"
      >
        {t("Switch profile")}
      </button>
      {asked && asking && (
        <ParentalPinModal
          mode={{ kind: "unlock", onUnlock, onCancel: () => setAsking(false) }}
          verify={asked.verify}
          reason={names ? line : undefined}
          kids
          onTop
        />
      )}
    </div>,
    document.body,
  );
}

const BUBBLES = [
  { left: 8, size: 14 },
  { left: 22, size: 9 },
  { left: 38, size: 18 },
  { left: 56, size: 11 },
  { left: 70, size: 15 },
  { left: 84, size: 10 },
  { left: 93, size: 13 },
];

export function Bubbles() {
  return (
    <div className="pointer-events-none absolute inset-0">
      {BUBBLES.map((b, i) => (
        <span
          key={i}
          className="curfew-bubble absolute bottom-0 rounded-full bg-white/25"
          style={{
            left: `${b.left}%`,
            width: `${b.size}px`,
            height: `${b.size}px`,
            animationDelay: `-${(1 + ((i * 1.7) % 6)).toFixed(1)}s`,
            animationDuration: `${6 + (i % 4)}s`,
          }}
        />
      ))}
    </div>
  );
}
