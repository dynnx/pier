import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { emitListToast } from "@/components/lists/list-toast";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import { useBigPicture } from "@/lib/big-picture";
import { childIsOpen, useWhoIsHere } from "@/lib/child-open";
import { useT } from "@/lib/i18n";
import { useParental, useTabLocked } from "@/lib/parental";
import { useProfiles } from "@/lib/profiles";
import { onSetupOpened } from "@/lib/setup-share/arrived";
import { askGrownUp } from "@/lib/setup-share/gate";
import { readSetup, type SharedSetup } from "@/lib/setup-share/read";
import { useSetupChanges } from "./use-setup";

const SetupDialog = lazy(() => import("./setup-dialog"));

/**
 * Whoever may change Pier here: at once for a grown-up, after the PIN where Settings are locked, and
 * after a grown-up's PIN in a child's profile.
 */
export function useSetupGate() {
  const t = useT();
  const { profiles, activeProfile } = useProfiles();
  const { unlock } = useParental();
  const locked = useTabLocked("settings");
  const who = useWhoIsHere();
  const [asked, setAsked] = useState<(() => void) | null>(null);
  useEffect(() => setAsked(null), [who]);

  const pass = (go: () => void) => {
    if (childIsOpen()) {
      if (!activeProfile || !askGrownUp(profiles, activeProfile, go))
        emitListToast(t("Only a grown-up can change the setup here."), "error", undefined, 6000);
    } else if (locked) setAsked(() => go);
    else go();
  };
  const pin = asked && (
    <ParentalPinModal
      mode={{
        kind: "unlock",
        onCancel: () => setAsked(null),
        onUnlock: () => {
          setAsked(null);
          asked();
        },
      }}
      verify={unlock}
      reason={t("{page} is locked. Enter this profile's PIN to open it.", { page: t("Settings") })}
    />
  );
  return { pass, pin };
}

/** Shows a setup from a link or a code, once there is somebody to show it to. */
export function SetupHost() {
  const t = useT();
  const { pickerOpen } = useProfiles();
  const tv = useBigPicture().active;
  const who = useWhoIsHere();
  const { pass, pin } = useSetupGate();
  const { take } = useSetupChanges();
  const [text, setText] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ at: number; shared: SharedSetup } | null>(null);
  const count = useRef(0);
  useEffect(() => onSetupOpened(setText), []);
  // Shown for one person: the next one, or the same one later, has to pass the PIN again.
  useEffect(() => setSetup(null), [who]);

  // Nobody is here yet while the profiles are open, and a TV has no such window.
  const waits = text === null || pickerOpen || tv;
  useEffect(() => {
    if (waits) return;
    setText(null);
    const got = readSetup(text);
    if (!got.ok) {
      emitListToast(
        got.why === "newer"
          ? t("This setup was made with a newer Pier. Update Pier to open it.")
          : t("This isn't a whole setup link. Copy it again."),
        "error",
        undefined,
        6000,
      );
      return;
    }
    pass(() => setSetup({ at: ++count.current, shared: got.setup }));
  }, [waits, text]);

  return (
    <>
      {pin}
      {setup && !tv && (
        <Suspense fallback={null}>
          <SetupDialog
            key={setup.at}
            setup={setup.shared}
            onTake={(parts) => take(setup.shared, parts)}
            onClose={() => setSetup(null)}
          />
        </Suspense>
      )}
    </>
  );
}
